// Run the actual routing expressions without a network connection.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
for (const file of ["booking.js", "success.html", "login.html", "admin.html", "tax-settings.html"]) {
  const source = fs.readFileSync("public/" + file, "utf8");
  const definitions = source.match(/const (?:PROD_WS_URL|IS_LOCAL|API_URL|WS_API_URL) = [^;]+;/g);
  assert.ok(definitions, file);
  for (const hostname of ["localhost", "127.0.0.1", "preview.onrender.com", "www.escapelakenorman.com", "escapelakenorman.com"]) {
    const origin = "https://" + hostname;
    const local = ["localhost", "127.0.0.1"].includes(hostname);
    const result = vm.runInNewContext(definitions.join("\n") +
      "\n({api: API_URL, socket: typeof WS_API_URL === 'string' && WS_API_URL})",
      { window: { location: { hostname, origin } } });
    assert.equal(result.api, local ? "http://" + hostname + ":3001" : "", file);
    if (file === "admin.html") {
      assert.equal(result.socket, local ? result.api : hostname.endsWith(".onrender.com")
        ? origin : "https://escapelakenorman-api-l2da.onrender.com");
    }
  }
}
const cancel = fs.readFileSync("public/cancel.html", "utf8");
assert.doesNotMatch(cancel, /booking has been canceled|setTimeout/i);
assert.match(cancel, /on hold/);
const home = fs.readFileSync("public/index.html", "utf8");
const listing = JSON.parse(home.match(/<script type="application\/ld\+json">([\s\S]+?)<\/script>/)[1]);
assert.equal(listing.priceRange, undefined);
console.log("Guest and admin routing, checkout exit and listing metadata passed");
