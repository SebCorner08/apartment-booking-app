// Run against the local page and CSS, with no remote services or bookings.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");
const chrome = process.env.CHROME_BIN || "google-chrome";
if (spawnSync(chrome, ["--version"]).status !== 0) {
  if (process.env.GITHUB_ACTIONS) throw Error("Chrome required for layout verification");
  console.log("SKIP mobile layout, set CHROME_BIN to run");
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "booking-layout-"));
try {
  const html = fs.readFileSync("public/index.html", "utf8")
    .replace(/<script\s+[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<link\b[^>]*>/gi, "")
    .replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>${fs.readFileSync("public/style.css", "utf8")}</style>`);
  const file = path.join(dir, "mobile.html");
  const probe = () => {
    const find = s => document.querySelector(s);
    const rect = s => find(s).getBoundingClientRect();
    const cards = [...document.querySelectorAll(".homepage-contact-option")];
    const inside = r => r.left >= -1 && r.right <= innerWidth + 1 && r.width > 0;
    const check = (ok, name) => { if (!ok) throw Error(name); };
    try {
      check(innerWidth === WIDTH, "viewport");
      check(cards.length === 3 && cards.every(c => inside(c.getBoundingClientRect())), "card bounds");
      check((cards[0].getBoundingClientRect().top !== cards[1].getBoundingClientRect().top) === (innerWidth <= 850), "card columns");
      check(inside(rect(".nav-toggle")), "menu");
      const menu = find("#nav-menu-mobile");
      find(".nav-toggle").click();
      check(!menu.inert && menu.classList.contains("show-menu"), "menu opens");
      check(find(".nav-toggle").tagName === "BUTTON", "keyboard menu toggle");
      check(getComputedStyle(menu).overflowY === "auto", "menu scroll enabled");
      menu.scrollTop = menu.scrollHeight;
      const reviews = rect('.nav-link-mobile[href="#reviews"]');
      check(reviews.top >= 0 && reviews.bottom <= innerHeight + 1, "last link reachable");
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      check(menu.inert && document.activeElement === find(".nav-toggle"), "menu closes");
      find(".contact-fab summary").click();
      check(inside(rect(".contact-fab-menu")), "contact menu");
      find("#weekly-rental-btn").hidden = false;
      find("#weekly-rental-btn").disabled = false;
      check(inside(rect("#weekly-rental-btn")), "weekly");
      find("#confirm-modal").classList.add("show");
      check(rect(".contact-fab").width === 0, "no chat overlay");
      const box = find(".confirm-modal");
      box.style.animation = "none";
      box.scrollTop = box.scrollHeight;
      const pay = rect("#confirm-accept");
      check(inside(pay) && pay.top >= 0 && pay.bottom <= innerHeight + 1, "payment action");
      parent.document.body.dataset.result = "pass";
    } catch (e) { parent.document.body.dataset.result = "fail-" + e.message; }
  };
  for (const [width, height] of [[360, 640], [390, 844], [844, 390], [932, 430], [1024, 768]]) {
    const page = html + `<script>window.Swiper = class {}; window.AOS = { init() {} };
      const WIDTH=${width};
      document.addEventListener("DOMContentLoaded", ${probe});</script>`;
    const src = page.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
    fs.writeFileSync(file, `<!doctype html><body><iframe width="${width}" height="${height}" srcdoc="${src}"></iframe></body>`);
    const result = spawnSync(chrome, ["--headless", "--disable-gpu", "--disable-background-networking",
      "--no-first-run", "--user-data-dir=" + dir + "/profile", "--window-size=1280,960",
      "--dump-dom", pathToFileURL(file).href], { encoding: "utf8", timeout: 30000 });
    const outcome = result.stdout?.match(/data-result="([^"]+)"/)?.[1];
    console.log(width, height, outcome || result.stderr?.slice(-300));
    assert.equal(outcome, "pass");
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
