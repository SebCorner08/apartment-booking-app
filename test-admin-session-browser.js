const assert = require("assert");
const fs = require("fs");

const login = fs.readFileSync("public/login.html", "utf8");
const admin = fs.readFileSync("public/admin.html", "utf8");
const taxSettings = fs.readFileSync("public/tax-settings.html", "utf8");
const netlify = fs.readFileSync("netlify.toml", "utf8");
const entry = fs.readFileSync("server/index.js", "utf8");
assert(entry.includes("websocket.attachToServer(server)"));
const server = fs.readFileSync("server/services/admin-websocket.js", "utf8");

const renderOrigin = "https://escapelakenorman-api-l2da.onrender.com";
const firstPartyApiPattern =
  /const API_URL = [\s\S]*?\?\s*`http:\/\/\$\{window\.location\.hostname\}:3001`\s*:\s*"";/;

for (const [name, source] of Object.entries({ login, admin, taxSettings })) {
  assert(
    !source.includes("admin_token"),
    `${name} must not access admin_token`,
  );
  assert(
    !source.includes("Authorization: `Bearer"),
    `${name} must not expose a bearer token`,
  );
  assert(
    source.includes('credentials: "include"'),
    `${name} must include the HttpOnly session cookie`,
  );
  assert(
    firstPartyApiPattern.test(source),
    `${name} must use same-origin /api requests in production`,
  );
  assert(
    !source.includes(`${renderOrigin}/api/`),
    `${name} must not call the Render HTTP API directly in production`,
  );
}

assert(admin.includes('id="btn-logout"'), "admin must expose logout control");
assert(
  admin.includes("/api/admin/logout"),
  "logout control must clear the server cookie",
);
const logoutHandlerStart = admin.indexOf('getElementById("btn-logout")');
const logoutHandlerEnd = admin.indexOf(
  "function createRow",
  logoutHandlerStart,
);
assert(
  logoutHandlerStart !== -1 && logoutHandlerEnd > logoutHandlerStart,
  "admin must register a logout click handler",
);
const logoutHandler = admin.slice(logoutHandlerStart, logoutHandlerEnd);
assert(
  logoutHandler.includes("if (!response.ok)"),
  "logout must reject non-success responses",
);
assert(
  logoutHandler.indexOf('window.location.href = "login.html"') <
    logoutHandler.indexOf("catch (error)"),
  "logout must redirect only on the successful path",
);
assert(
  logoutHandler.includes("Your session may still be active"),
  "logout failure must warn that the session may remain active",
);
assert(
  !logoutHandler.includes("finally"),
  "logout failure must not unconditionally redirect",
);
assert(
  admin.includes(`const PROD_WS_URL = "${renderOrigin}";`),
  "admin must keep the direct Render origin only for WebSocket transport",
);
assert(
  admin.includes("const WS_API_URL = IS_LOCAL ? API_URL") &&
    admin.includes("? window.location.origin : PROD_WS_URL;"),
  "admin must route WebSocket transport independently from first-party HTTP",
);
const websocketFunctionStart = admin.indexOf(
  "async function connectWebSocket()",
);
const websocketFunctionEnd = admin.indexOf(
  "// --- FUNCIONES DE AYUDA ---",
  websocketFunctionStart,
);
const websocketFunction = admin.slice(
  websocketFunctionStart,
  websocketFunctionEnd,
);
assert(
  websocketFunctionStart !== -1 &&
    websocketFunctionEnd > websocketFunctionStart,
  "admin must define the WebSocket connection flow",
);
assert(
  websocketFunction.includes("/api/admin/websocket-ticket") &&
    websocketFunction.indexOf("/api/admin/websocket-ticket") <
      websocketFunction.indexOf("new WebSocket"),
  "admin must authenticate before opening the WebSocket",
);
assert(
  websocketFunction.includes('"admin-updates"') &&
    websocketFunction.includes("admin-ticket.${ticket}"),
  "admin must present the scoped WebSocket ticket as a subprotocol",
);
assert(
  server.includes("new WebSocket.Server({") &&
    server.includes("noServer: true") &&
    server.includes("consumeTicket(ticket, origin)"),
  "server must authorize WebSocket upgrades before accepting clients",
);
assert(
  server.includes("client.isAdminAuthenticated") &&
    server.includes("client.adminSessionExpiresAt > Date.now()"),
  "server must broadcast admin updates only to authenticated live sessions",
);
assert(
  netlify.includes('from = "/api/*"') &&
    netlify.includes(`to = "${renderOrigin}/api/:splat"`) &&
    netlify.includes("status = 200"),
  "Netlify must proxy first-party /api requests to the authoritative backend",
);
assert(
  netlify.includes("Content-Security-Policy"),
  "Netlify must publish an explicit CSP",
);
assert(
  !/script-src[^;]*\*/.test(netlify),
  "CSP must not allow arbitrary script origins",
);
assert(
  /script-src[^;]*https:\/\/elfsightcdn\.com/.test(netlify) &&
    /script-src[^;]*https:\/\/universe-static\.elfsightcdn\.com/.test(netlify),
  "CSP must permit the Elfsight loader and widget bundle",
);

console.log(
  "admin browser session, first-party API, and CSP regression check passed",
);

// Exercise the rendered controls, including the evening before UTC midnight.
const vm = require("node:vm");
const rows = { activeTbody: [], pastTbody: [] };
const table = target => ({ appendChild(row) { target.push(row.innerHTML); } });
const draw = vm.runInNewContext(
  admin.slice(admin.indexOf("function createRow("), admin.indexOf("async function fetchAndRenderBookings")) + "\nrenderBookings",
  { document: { createElement: () => ({}) }, activeTbody: table(rows.activeTbody),
    pastTbody: table(rows.pastTbody), noActiveMsg: { style: {} }, noPastMsg: { style: {} } },
);
const stay = { id: 12, bookingStatus: "confirmed", checkIn: "2027-01-01", checkOut: "2027-01-08", paymentLinked: true };
draw({ active: [stay], completed: [{ ...stay, paymentLinked: false }],
  cancelled: [{ ...stay, bookingStatus: "cancelled" }] });
assert.match(rows.activeTbody[0], /1\/1\/2027/);
assert.match(rows.activeTbody[0], /1\/8\/2027/);
assert.match(rows.activeTbody[0], /btn-cancel/);
assert.doesNotMatch(rows.activeTbody[0], /btn-delete/);
assert.match(rows.pastTbody[0], /btn-delete/);
assert.doesNotMatch(rows.pastTbody.join(""), /btn-cancel/);
assert.doesNotMatch(rows.pastTbody[1], /btn-delete/);
console.log("Booking dates, active controls and protected payment history passed");
