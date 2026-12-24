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
  const tab = new Map();
  const context = {
    crypto: require("node:crypto").webcrypto,
    sessionStorage: { getItem: key => tab.get(key), setItem: (k,v) => tab.set(k,v) },
    window, location, URLSearchParams, navigator: { globalPrivacyControl: gpc },
    history: { replaceState(state) { this.state = state; location.search = ""; } },
    document: {
      getElementById: id => nodes[id] ||= {},
      createElement: () => ({}),
      head: { appendChild(tag) {
        assert.equal(location.search, "");
        scripts.push(tag);
      } },
    },
    localStorage: { getItem: key => choices.get(key), setItem: (k, v) => choices.set(k, v) },
  };
  vm.runInNewContext(source, context);
  window.history = context.history;
  return { window, nodes, scripts, context };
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
assert.equal(paid.window.dataLayer.at(-1)[0], "config");
assert.equal(paid.window.fbq.queue.at(-1)[1], "PageView");
function ready(p) {
  p.window.fbq.callMethod = (...args) => p.window.fbq.queue.push(args);
  for (const tag of p.scripts) tag.onload();
}
ready(paid);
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
ready(repeat);
assert.equal(repeat.window.dataLayer.at(-1)[0], "config");
assert.equal(repeat.window.fbq.queue.at(-1)[1], "PageView");
const changed = page("/success.html", enabled.replace("/Label", "/Replacement"));
changed.window.reportVerifiedStay(receipt);
ready(changed);
assert.equal(changed.window.dataLayer.at(-1)[1], "conversion");
assert.equal(changed.window.fbq.queue.at(-1)[1], "PageView");
const interrupted = page("/success.html");
const next = { ...receipt, transactionId: "booking-10", bookingId: 10 };
interrupted.window.reportVerifiedStay(next);
interrupted.scripts[0].onload();
const retry = page("/success.html");
retry.window.reportVerifiedStay(next);
ready(retry);
assert.equal(retry.window.dataLayer.at(-1)[0], "config");
assert.equal(retry.window.fbq.queue.at(-1)[1], "Purchase");
assert.doesNotMatch(JSON.stringify([...choices]), /private/);
assert.doesNotMatch(JSON.stringify(paid.window.history.state), /private/);
const csp = fs.readFileSync("netlify.toml","utf8");
assert.match(csp, /script-src [^;]*https:\/\/www\.google\.com /);
assert.match(csp, /connect-src [^;]*https:\/\/ad\.doubleclick\.net /);
// Render serves the same static pages. Its Helmet policy must permit the
// reviewed ad destinations and review widget without requiring a deployed site.
const renderServer = fs.readFileSync("server/index.js", "utf8");
const policy = renderServer.split("contentSecurityPolicy:")[1].split("}),")[0];
for (const [key, origins] of Object.entries({
  scriptSrc: [
    "www.google.com", "www.googletagmanager.com", "www.googleadservices.com",
    "connect.facebook.net", "elfsightcdn.com", "universe-static.elfsightcdn.com",
  ],
  frameSrc: ["www.googletagmanager.com", "td.doubleclick.net"],
  connectSrc: [
    "ad.doubleclick.net", "www.facebook.com", "connect.facebook.net", "www.google.com",
    "www.googleadservices.com", "googleads.g.doubleclick.net", "www.googletagmanager.com",
    "pagead2.googlesyndication.com",
  ],
})) {
  const directive = policy.split(key + ":")[1].split(/\n +\],/)[0];
  for (const host of origins) {
    assert.ok(directive.includes('"https://' + host + '"'), "Render " + key + " missing " + host);
  }
}
(async () => {
  const success = fs.readFileSync("public/success.html","utf8").split("<script>")[1].split("</script>")[0];
  const message = {};
  let onReady, requests = 0;
  const context = { ...paid.context, AbortSignal,
    document: { addEventListener: (_, cb) => { onReady=cb; }, getElementById: () => message },
    fetch: async (_, options) => {
      requests++;
      assert.equal(JSON.parse(options.body).sessionId, "private");
      return { ok:true, json:async()=>({...receipt, checkIn:"2027-01-01",checkOut:"2027-01-08"}) };
    },
  };
  vm.runInNewContext(success, context);
  await onReady();
  assert.equal(requests,1);
  assert.match(message.textContent,/Reservation #9 confirmed/);
  context.window.history.state = null;
  await onReady();
  assert.equal(requests,1);
  assert.match(message.textContent,/Missing payment reference/);
  console.log("PASS: consent, refresh verification, privacy, CSP, destination dedup and partial retries");
})().catch(error => {console.error(error);process.exitCode=1;});
