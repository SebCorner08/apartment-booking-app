const { get, run } = require("./db-promises");

// A paid session may arrive after its hold expired. Recheck all local inventory
// atomically on both confirmation paths. Unresolved conflicts require operator
// reconciliation and must not be acknowledged as successful Stripe events.
async function insertConfirmedBooking(db, {
  checkIn, checkOut, sessionId, rentalType, guests, holdId, allowCancelledReplay = false,
}, write = run) {
  if (!sessionId || !checkIn || !checkOut || checkIn >= checkOut) {
    throw new Error("Invalid paid booking");
  }
  const insert = await write(db,
    `INSERT OR IGNORE INTO bookings
       (checkIn, checkOut, bookingStatus, stripePaymentId, rental_type, guests)
     SELECT ?, ?, 'confirmed', ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM bookings
       WHERE bookingStatus = 'confirmed' AND ? < checkOut AND ? > checkIn
     ) AND NOT EXISTS (
       SELECT 1 FROM external_blocks WHERE ? < checkOut AND ? > checkIn
     ) AND NOT EXISTS (
       SELECT 1 FROM booking_holds
       WHERE status = 'active' AND expires_at > datetime('now')
         AND ? < checkOut AND ? > checkIn AND id IS NOT ?
     )`,
    [checkIn, checkOut, sessionId, rentalType, guests,
      checkIn, checkOut, checkIn, checkOut, checkIn, checkOut, holdId || null],
  );
  if (insert.changes === 1) return insert;

  // SQLite lastID after an ignored insert can belong to an unrelated row.
  const saved = await get(db,
    "SELECT id, checkIn, checkOut, bookingStatus FROM bookings WHERE stripePaymentId = ?",
    [sessionId]);
  const sameStay = saved && saved.checkIn === checkIn && saved.checkOut === checkOut;
  // Only a verified webhook may acknowledge an already cancelled payment.
  // A browser return must still fail instead of showing a confirmed receipt.
  if (allowCancelledReplay && sameStay && saved.bookingStatus === "cancelled") {
    return { changes: 0, cancelledReplay: true };
  }
  if (!sameStay || saved.bookingStatus !== "confirmed") {
    const error = new Error("Paid booking conflict requires reconciliation");
    error.code = "BOOKING_CONFLICT";
    throw error;
  }
  return { changes: 0, lastID: saved.id };
}

module.exports = { insertConfirmedBooking };

