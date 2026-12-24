const { bookingEmail } = require("../booking-email");
const { CALENDAR_UNAVAILABLE } = require("../services/calendar-service");

function registerStripeWebhookRoute(app, {
  testOnly = false,
  express,
  stripe,
  db,
  webhookSecret,
  broadcastAdminUpdate,
}) {
  app.post(
    "/api/stripe/webhook",
    express.raw({ type: "application/json" }),
    async (req, res) => {
      const {
        handleStripeWebhookRequest,
      } = require("../stripe-webhook-persistence");
      return handleStripeWebhookRequest({
        testOnly,
        req,
        res,
        stripe,
        db,
        webhookSecret,
        broadcastAdminUpdate,
      });
    },
  );
}

function registerPaymentRoutes(app, {
  testOnly = false,
  confirmation = bookingEmail,
  checkoutLimiter,
  mockPayments,
  mockSessions,
  stripe,
  db,
  domain,
  airbnbIcalUrl,
  maxGuests,
  maxAdvanceMonths,
  pricingService,
  bookingService,
  syncAirbnbCalendar,
  broadcastAdminUpdate,
}) {
  app.post("/api/create-checkout-session", checkoutLimiter, async (req, res) => {
    const { checkIn, checkOut, rental_type, months, guests } = req.body;

    if (!mockPayments && !stripe) {
      return res
        .status(503)
        .json({ error: "Payments are not configured on the server" });
    }

    const guestsInt = guests === undefined ? 2 : parseInt(guests, 10);
    if (!Number.isInteger(guestsInt) || guestsInt < 1 || guestsInt > maxGuests) {
      return res
        .status(400)
        .json({ error: `Guests must be between 1 and ${maxGuests}` });
    }

    const todayStr = new Date().toISOString().split("T")[0];
    const maxAdvanceDate = new Date();
    maxAdvanceDate.setUTCMonth(maxAdvanceDate.getUTCMonth() + maxAdvanceMonths);
    const maxAdvanceStr = maxAdvanceDate.toISOString().split("T")[0];

    let finalCheckIn = checkIn;
    let finalCheckOut = checkOut;
    let nights = null;
    let monthsInt = null;
    let duration = null;
    let weeks = null;

    if (rental_type === "monthly") {
      monthsInt = Number(months);
      if (!Number.isInteger(monthsInt) || monthsInt < 1 || monthsInt > 12) {
        return res.status(400).json({ error: "Invalid number of months" });
      }
      duration = pricingService.monthlyDuration(checkIn, monthsInt);
      if (!duration || checkIn < todayStr) {
        return res.status(400).json({ error: "Missing or invalid start date" });
      }
      if (checkIn > maxAdvanceStr) {
        return res.status(400).json({
          error: `Bookings can only be made up to ${maxAdvanceMonths} months in advance`,
        });
      }
      finalCheckOut = duration.checkOut;
    } else {
      nights = bookingService.nightsBetween(checkIn, checkOut);
      if (!nights) {
        return res
          .status(400)
          .json({ error: "Missing or invalid check-in/check-out dates" });
      }
      if (checkIn < todayStr) {
        return res
          .status(400)
          .json({ error: "Check-in date cannot be in the past" });
      }
      if (checkIn > maxAdvanceStr) {
        return res.status(400).json({
          error: `Bookings can only be made up to ${maxAdvanceMonths} months in advance`,
        });
      }
      if (nights > pricingService.MAX_NIGHTS) {
        return res
          .status(400)
          .json({ error: `Maximum stay is ${pricingService.MAX_NIGHTS} nights` });
      }
      if (rental_type === "weekly") {
        const duration = pricingService.weeklyDuration(checkIn, checkOut);
        if (!duration) {
          return res.status(400).json({ error: "Weekly stays must be 1–52 whole weeks (7 nights per week) with valid dates" });
        }
        weeks = duration.weeks;
      }
    }

    let holdId = null;
    let stripeCreateStarted = false;
    try {
      const rates = await pricingService.loadRatesFromDB();
      if (rental_type === "weekly" && rates.weekly_rate <= 0) {
        return res.status(400).json({ error: "Weekly rentals are not currently available" });
      }
      if (rental_type !== "monthly" && rental_type !== "weekly" && nights < rates.minimum_nights) {
        return res
          .status(400)
          .json({ error: `Minimum stay is ${rates.minimum_nights} nights` });
      }
      const pricing =
        rental_type === "monthly"
          ? pricingService.calculateMonthlyPrice(monthsInt, rates.monthly_rate, rates, duration)
          : rental_type === "weekly"
          ? pricingService.calculateWeeklyPrice(weeks, rates.weekly_rate, rates.cleaning_fee, rates)
          : pricingService.calculateTotalPrice(
              nights,
              rates.nightly_rate,
              rates.cleaning_fee,
              rates,
            );

      if (!pricing.total || pricing.total <= 0) {
        return res.status(400).json({ error: "Invalid booking amount" });
      }

      if (airbnbIcalUrl) {
        try {
          await syncAirbnbCalendar();
        } catch {
          return res.status(503).json({ error: CALENDAR_UNAVAILABLE, code: "CALENDAR_UNAVAILABLE" });
        }
      }

      bookingService.cleanupExpiredHolds();
      holdId = await bookingService.createHold({
        checkIn: finalCheckIn,
        checkOut: finalCheckOut,
        rentalType: pricing.rental_type,
      });
      if (!holdId) {
        return res
          .status(409)
          .json({ error: "Selected dates are no longer available" });
      }

      const metadata = {
        ...(confirmation.enabled && !mockPayments ? { booking_email: "v1" } : {}),
        hold_id: holdId,
        checkIn: finalCheckIn,
        checkOut: finalCheckOut,
        rental_type: pricing.rental_type,
        guests: String(guestsInt),
      };

      let productName;
      let productDescription;
      if (rental_type === "monthly") {
        metadata.months = String(monthsInt);
        productName = "Lakeside Serenity - Monthly Rental";
        productDescription = `${monthsInt} month(s): ${finalCheckIn} to ${finalCheckOut}`;
      } else if (rental_type === "weekly") {
        metadata.weeks = String(weeks);
        metadata.nights = String(nights);
        productName = "Lakeside Serenity - Weekly Rental";
        productDescription = `${weeks} week(s), ${nights} nights: ${finalCheckIn} to ${finalCheckOut}`;
      } else {
        metadata.nights = String(nights);
        productName = "Lakeside Serenity - Apartment Stay";
        productDescription = `${nights} night(s): ${finalCheckIn} to ${finalCheckOut}`;
      }

      if (mockPayments) {
        const mockId = `mock_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        await bookingService.linkHoldSession(holdId, mockId);
        mockSessions.set(mockId, { payment_status: "paid", amount_total: Math.round(pricing.total * 100), currency: "usd", metadata });
        return res.json({
          id: mockId,
          url: `${domain}/success.html?session_id=${mockId}`,
          pricing,
        });
      }

      // A transport failure can occur after Stripe creates a payable session.
      // Keep its hold on any later failure; never retry create or free inventory
      // merely because this request cannot confirm session creation/linkage.
      stripeCreateStarted = true;
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ["card"],
        line_items: [
          {
            price_data: {
              currency: "usd",
              product_data: { name: productName, description: productDescription },
              unit_amount: Math.round(pricing.total * 100),
            },
            quantity: 1,
          },
        ],
        mode: "payment",
        expires_at: Math.floor(Date.now() / 1000) + 32 * 60,
        success_url: `${domain}/success.html?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${domain}/cancel.html`,
        metadata,
      });

      if (testOnly && session.livemode !== false) throw new Error("Expected sandbox checkout");
      await bookingService.linkHoldSession(holdId, session.id);
      res.json({ id: session.id, url: session.url, pricing });
    } catch (error) {
      if (holdId && !stripeCreateStarted) {
        try {
          await bookingService.releaseHold(holdId);
        } catch {
          console.error("Failed to release checkout hold; retained until expiry.");
        }
      }
      // The 35-minute hold outlives the session's fixed 32-minute expiry. A
      // successful/expired Stripe webhook can still reconcile it by metadata.
      console.error("Checkout could not complete:", error.code || "CHECKOUT_FAILED");
      res.status(503).json({ error: "Checkout could not be completed. Please try again shortly." });
    }
  });

  app.post("/api/bookings", async (req, res) => {
    const { sessionId } = req.body;
    if (typeof sessionId !== "string" || !sessionId) return res.status(400).json({ error: "Missing required fields" });

    try {
      let session;
      if (mockPayments && sessionId.startsWith("mock_")) {
        const mock = mockSessions.get(sessionId);
        if (!mock) return res.status(400).json({ error: "Mock session not found" });
        session = { id: sessionId, ...mock };
      } else {
        if (!stripe) return res.status(503).json({ error: "Payments unavailable" });
        session = await stripe.checkout.sessions.retrieve(sessionId);
      }

      if ((testOnly && session.livemode !== false) ||
          session.id !== sessionId || session.payment_status !== "paid" ||
          !Number.isSafeInteger(session.amount_total) || session.amount_total <= 0 ||
          session.currency !== "usd") {
        return res.status(400).json({ error: "Payment not confirmed" });
      }

      const meta = session.metadata || {};
      const checkIn = meta.checkIn;
      const checkOut = meta.checkOut;
      if (!checkIn || !checkOut) {
        return res.status(400).json({ error: "Session has no booking metadata" });
      }
      const rentalType = meta.rental_type || "short_stay";
      const guests = parseInt(meta.guests, 10) || 2;
      const result = await bookingService.recordConfirmedBooking({
        checkIn, checkOut, sessionId: session.id, rentalType, guests, holdId: meta.hold_id,
      });
      await bookingService.confirmHold(meta.hold_id, session.id);
      broadcastAdminUpdate();
      // Email failure cannot invalidate a paid stay. Signed event replay
      // independently retries delivery with the same provider key.
      try {
        await confirmation.notify(db, session, result.lastID);
      } catch {
        console.warn("Booking confirmation email pending", result.lastID);
      }
      res.status(201).json({
        message: "Booking created successfully",
        bookingId: result.lastID,
        transactionId: "booking-" + result.lastID,
        amount: session.amount_total / 100,
        currency: session.currency.toUpperCase(),
        checkIn,
        checkOut,
      });
    } catch (error) {
      console.error("Booking creation error:", error);
      res.status(error.code === "BOOKING_CONFLICT" ? 409 : 500).json({
        error: "Unable to verify this booking. Contact the host before paying again.",
      });
    }
  });
}

module.exports = { registerStripeWebhookRoute, registerPaymentRoutes };

