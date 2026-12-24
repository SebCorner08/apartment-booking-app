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
  function script(src, provider, destination, report) {
    const transaction = receipt;
    const marker = transaction && ["reported", provider, destination, transaction.transactionId].join(":");
    const tag = document.createElement("script");
    tag.async = true;
    tag.src = src;
    tag.referrerPolicy = "no-referrer";
    // Keep retries possible until this destination has accepted the event.
    tag.onload = () => {
      if (!marker || read(marker) || read(consentKey) !== "yes") return;
      try {
        report(transaction);
        save(marker, "yes");
      } catch { /* retry on a subsequent verified visit */ }
    };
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
      script("https://www.googletagmanager.com/gtag/js?id=" + id, "google", google,
        ({ transactionId, amount: value, currency }) => {
          window.gtag("event", "conversion", {
            send_to: google, transaction_id: transactionId, value, currency,
          });
        });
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
      script("https://connect.facebook.net/en_US/fbevents.js", "meta", meta,
        ({ transactionId, amount: value, currency }) => {
          if (typeof window.fbq.callMethod !== "function") throw new Error("Pixel unavailable");
          window.fbq("track", "Purchase", { value, currency }, { eventID: transactionId });
        });
    }
  }
  if (successPage) {
    window.reportVerifiedStay = booking => {
      if (booking.transactionId !== "booking-" + booking.bookingId ||
          !Number.isSafeInteger(booking.bookingId) || booking.bookingId <= 0 ||
          booking.currency !== "USD" || !Number.isFinite(booking.amount) ||
          booking.amount <= 0 || read(consentKey) !== "yes") return;
      // Only scrub the URL when this tab can re-verify the receipt on refresh.
      const reference = new URLSearchParams(location.search).get("session_id");
      if (reference) {
        const key = "checkout-" + crypto.randomUUID();
        try {
          sessionStorage.setItem(key, reference);
          history.replaceState({ checkoutKey: key }, "", "/success.html");
        } catch { return; }
      }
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
