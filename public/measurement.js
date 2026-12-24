// Public identifiers only. Leave blank to disable each provider.
(() => {
  const google = ""; // AW-123456789/ConversionLabel
  const meta = ""; // numeric pixel ID
  const hasGoogle = /^AW-\d+\/[a-zA-Z0-9_-]+$/.test(google);
  const hasMeta = /^\d{5,25}$/.test(meta);
  if ((!hasGoogle && !hasMeta) || navigator.globalPrivacyControl === true ||
      navigator.doNotTrack === "1" || window.location.protocol !== "https:") return;

  const consentKey = "booking-ad-choice-v1";
  const successPage = window.location.pathname === "/success.html";
  let loaded = false;
  let receipt;
  function read(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); } catch { /* no persistent choice */ }
  }
  function script(src) {
    const tag = document.createElement("script");
    tag.async = true;
    tag.src = src;
    tag.referrerPolicy = "no-referrer";
    document.head.appendChild(tag);
  }
  function load() {
    if (loaded || read(consentKey) !== "yes") return;
    // Never load vendor scripts on a checkout URL carrying a session reference.
    if (successPage && (!receipt || location.search || location.hash)) return;
    if (new URLSearchParams(location.search).has("session_id")) return;
    loaded = true;
    if (hasGoogle) {
      const id = google.split("/")[0];
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag("js", new Date());
      window.gtag("config", id, { allow_ad_personalization_signals: false });
      script("https://www.googletagmanager.com/gtag/js?id=" + id);
    }
    if (hasMeta) {
      const fbq = function () {
        if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments);
        else fbq.queue.push(arguments);
      };
      window.fbq = window._fbq = fbq;
      fbq.queue = [];
      fbq.push = fbq;
      fbq.loaded = true;
      fbq.version = "2.0";
      fbq("set", "autoConfig", false, meta);
      fbq("init", meta);
      fbq("track", "PageView");
      script("https://connect.facebook.net/en_US/fbevents.js");
    }
    if (!receipt) return;
    const { transactionId, amount: value, currency } = receipt;
    const key = "reported-" + transactionId;
    if (read(key)) return;
    if (hasGoogle) window.gtag("event", "conversion", {
      send_to: google, transaction_id: transactionId, value, currency,
    });
    if (hasMeta) window.fbq("track", "Purchase", { value, currency }, { eventID: transactionId });
    save(key, "yes");
  }
  if (successPage) {
    window.reportVerifiedStay = booking => {
      if (booking.transactionId !== "booking-" + booking.bookingId ||
          !Number.isSafeInteger(booking.bookingId) || booking.bookingId <= 0 ||
          booking.currency !== "USD" || !Number.isFinite(booking.amount) ||
          booking.amount <= 0 || read(consentKey) !== "yes") return;
      history.replaceState(null, "", "/success.html");
      receipt = { transactionId: booking.transactionId, amount: booking.amount, currency: booking.currency };
      load();
    };
    return;
  }
  const panel = document.getElementById("ad-choice");
  const settings = document.getElementById("ad-settings");
  if (!panel || !settings) return;
  settings.hidden = false;
  panel.hidden = !!read(consentKey);
  settings.onclick = () => { panel.hidden = false; panel.focus(); };
  function choose(choice) {
    save(consentKey, choice);
    panel.hidden = true;
    if (choice === "no" && loaded) location.reload();
    if (choice === "yes") load();
  }
  document.getElementById("ad-allow").onclick = () => choose("yes");
  document.getElementById("ad-decline").onclick = () => choose("no");
  load();
})();
