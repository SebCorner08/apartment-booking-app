const { CALENDAR_UNAVAILABLE } = require("../services/calendar-service");

function registerBookingRoutes(app, { db, ensureFreshAirbnbCalendar, missingRequiredFeed }) {
  // Registered before payment routes. Missing production configuration must
  // never silently disable availability checks. Keep paid returns and webhooks
  // online so payments already in progress can still be reconciled.
  if (missingRequiredFeed) {
    const unavailable = (_req, res) => {
      res.set("Cache-Control", "no-store");
      res.status(503).json({ error: CALENDAR_UNAVAILABLE, code: "CALENDAR_UNAVAILABLE" });
    };
    app.get("/api/bookings", unavailable);
    app.post("/api/create-checkout-session", unavailable);
    return;
  }

  app.get("/api/bookings", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      await ensureFreshAirbnbCalendar();
    } catch {
      return res.status(503).json({ error: CALENDAR_UNAVAILABLE, code: "CALENDAR_UNAVAILABLE" });
    }
    const sql = `
      SELECT checkIn, checkOut FROM bookings WHERE bookingStatus = 'confirmed'
      UNION ALL
      SELECT checkIn, checkOut FROM external_blocks
      UNION ALL
      SELECT checkIn, checkOut FROM booking_holds
      WHERE status = 'active' AND expires_at > datetime('now')
    `;
    db.all(sql, [], (err, rows) => {
      if (err) {
        console.error("Error fetching bookings:", err);
        return res.status(500).json({ error: err.message });
      }
      res.json(rows.map((row) => ({ from: row.checkIn, to: row.checkOut })));
    });
  });
}

module.exports = { registerBookingRoutes };
