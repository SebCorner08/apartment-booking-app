"use strict";

const { createHash } = require("node:crypto");
const { run, get } = require("./db-promises");

const address = value => typeof value === "string" &&
  /^[^\s,;<>@]+@[^\s,;<>@]+\.[^\s,;<>@]+$/.test(value);

function createBookingEmail(env, send = globalThis.fetch) {
  const enabled = env.BOOKING_EMAIL_ENABLED === "true" && !!env.RESEND_API_KEY &&
    address(env.BOOKING_EMAIL_FROM);
  const pending = new Map();

  async function deliver(db, session, bookingId, key, to) {
    // Only successful acknowledgements are durable. The provider key also
    // protects concurrent workers and an interrupted write after acceptance.
    await run(db, `CREATE TABLE IF NOT EXISTS booking_email_receipts (
      booking_id INTEGER PRIMARY KEY, accepted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    if (await get(db, "SELECT 1 FROM booking_email_receipts WHERE booking_id = ?", [bookingId])) return;
    const booking = await get(db, `SELECT checkIn, checkOut FROM bookings
      WHERE id = ? AND stripePaymentId = ? AND bookingStatus = 'confirmed'`,
    [bookingId, session.id]);
    if (!booking) return;
    const response = await send("https://api.resend.com/emails", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(4000),
      headers: {
        "Authorization": "Bearer " + env.RESEND_API_KEY,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({
        from: env.BOOKING_EMAIL_FROM, to: [to],
        subject: "Lakeside Serenity reservation #" + bookingId + " confirmed",
        text: [
          "Your reservation at Lakeside Serenity is confirmed.",
          "Reservation #" + bookingId,
          "Arrival: " + booking.checkIn,
          "Departure: " + booking.checkOut,
          "Paid: USD " + (session.amount_total / 100).toFixed(2),
          "Keep this email for your records. Please do not pay again.",
        ].join("\n"),
      }),
    });
    if (!response.ok || !(await response.json()).id) throw new Error("Delivery not acknowledged");
    await run(db, "INSERT OR IGNORE INTO booking_email_receipts (booking_id) VALUES (?)", [bookingId]);
  }

  async function notify(db, session, bookingId) {
    if (!enabled || session.livemode !== true || session.mode !== "payment" ||
        session.payment_status !== "paid" || session.currency !== "usd" ||
        !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0 ||
        !session.metadata?.hold_id || session.metadata.charge_id ||
        session.metadata.booking_email !== "v1") return;
    // Never resend beyond Resend's 24-hour idempotency window, even if a
    // process died after sending and before recording provider acceptance.
    const age = Date.now() / 1000 - session.created;
    if (!Number.isSafeInteger(session.created) || age < -60 || age >= 23 * 3600) return;
    const to = session.customer_details?.email || session.customer_email;
    if (!address(to)) {
      console.warn("Booking confirmation missing a valid recipient", bookingId);
      return;
    }
    const key = "booking/" + createHash("sha256").update(session.id).digest("hex");
    if (!pending.has(key)) {
      pending.set(key, deliver(db, session, bookingId, key, to)
        .catch(() => { throw new Error("Confirmation email pending for booking " + bookingId); })
        .finally(() => pending.delete(key)));
    }
    return pending.get(key);
  }

  return { enabled, notify };
}

module.exports = { createBookingEmail, bookingEmail: createBookingEmail(process.env) };
