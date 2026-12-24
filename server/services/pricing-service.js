const {
  DEFAULT_PRICING,
  MAX_NIGHTS,
  normalizePricingRow,
  mergePricingSettings,
  validateRequiredTaxUpdate,
} = require("../pricing-settings");

function createPricingService(db) {
  function getTaxConfig() {
    return {
      mecklenburg_sales: DEFAULT_PRICING.mecklenburg_sales,
      mecklenburg_occupancy: DEFAULT_PRICING.mecklenburg_occupancy,
    };
  }

  function calculateTotalPrice(
    nights,
    pricePerNight,
    cleaningFee = DEFAULT_PRICING.cleaning_fee,
    taxRates = null,
    stayNights = nights,
  ) {
    if (!taxRates) taxRates = getTaxConfig();
    // One continuous reservation for the same renter. NC G.S. 105-164.4F(e)(2)
    // and 153A-155(c) apply the same 90-day threshold to both taxes.
    if (stayNights >= 90) taxRates = { mecklenburg_sales: 0, mecklenburg_occupancy: 0 };
    // Sum the displayed line items in cents so the breakdown and Checkout agree.
    const subtotalCents = Math.round(nights * pricePerNight * 100);
    const cleaningCents = Math.round(cleaningFee * 100);
    const taxableCents = subtotalCents + cleaningCents;
    const salesCents = Math.round(taxableCents * taxRates.mecklenburg_sales / 100);
    const occupancyCents = Math.round(taxableCents * taxRates.mecklenburg_occupancy / 100);
    const taxCents = salesCents + occupancyCents;
    return {
      rental_type: "short_stay",
      nights,
      nightly_rate: pricePerNight,
      subtotal: subtotalCents / 100,
      cleaning_fee: cleaningCents / 100,
      mecklenburg_sales_tax: salesCents / 100,
      mecklenburg_occupancy_tax: occupancyCents / 100,
      total_tax: taxCents / 100,
      total: (taxableCents + taxCents) / 100,
      tax_rates: {
        mecklenburg_sales: taxRates.mecklenburg_sales,
        mecklenburg_occupancy: taxRates.mecklenburg_occupancy,
      },
    };
  }

  function monthlyDuration(checkIn, months) {
    if (!Number.isInteger(months) || months < 1 || months > 12 ||
        typeof checkIn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(checkIn)) return null;
    const start = new Date(checkIn + "T00:00:00Z");
    if (!Number.isFinite(+start) || start.toISOString().slice(0, 10) !== checkIn) return null;
    const end = new Date(start);
    end.setUTCMonth(start.getUTCMonth() + months + 1, 0);
    end.setUTCDate(Math.min(start.getUTCDate(), end.getUTCDate()));
    if (end.getUTCFullYear() > 9999) return null;
    return { checkIn, checkOut: end.toISOString().slice(0, 10), nights: (end - start) / 86400000 };
  }

  function calculateMonthlyPrice(months, monthlyRate, taxRates, duration) {
    // Legacy undated quotes are unambiguous except for a three-month stay.
    if (!duration && months === 3) throw new Error("Start date required");
    const stayNights = duration ? duration.nights : months * 28;
    const { nightly_rate, nights, cleaning_fee, ...pricing } = calculateTotalPrice(
      months, monthlyRate, 0, taxRates, stayNights,
    );
    return { ...pricing, ...duration, rental_type: "monthly", months, monthly_rate: monthlyRate };
  }

  function weeklyDuration(checkIn, checkOut) {
    const validDate = (value) => {
      if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
      const date = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    };
    if (!validDate(checkIn) || !validDate(checkOut)) return null;
    const nights = (new Date(`${checkOut}T00:00:00Z`) - new Date(`${checkIn}T00:00:00Z`)) / 86400000;
    if (nights < 7 || nights > MAX_NIGHTS || nights % 7 !== 0) return null;
    return { nights, weeks: nights / 7 };
  }

  function calculateWeeklyPrice(weeks, weeklyRate, cleaningFee, taxRates) {
    // Use the same fee, tax and rounding policy as short stays, once per stay.
    const { nightly_rate, ...pricing } = calculateTotalPrice(
      weeks, weeklyRate, cleaningFee, taxRates, weeks * 7,
    );
    return {
      ...pricing,
      rental_type: "weekly",
      nights: weeks * 7,
      weeks,
      weekly_rate: weeklyRate,
    };
  }

  function getLatestPricingRow() {
    const sql = `
      SELECT nightly_rate, monthly_rate, weekly_rate, cleaning_fee, minimum_nights,
             mecklenburg_sales, mecklenburg_occupancy
      FROM tax_settings
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `;
    return db.pricingReady.then(
      () =>
        new Promise((resolve, reject) => {
          db.get(sql, [], (err, row) => (err ? reject(err) : resolve(row)));
        }),
    );
  }

  async function loadRatesFromDB() {
    return normalizePricingRow(await getLatestPricingRow());
  }

  async function loadTaxSettingsFromDB() {
    const rates = await loadRatesFromDB();
    return {
      mecklenburg_sales: rates.mecklenburg_sales,
      mecklenburg_occupancy: rates.mecklenburg_occupancy,
    };
  }

  let pricingUpdateQueue = Promise.resolve();
  function savePricingSettings(updates) {
    const operation = pricingUpdateQueue.then(async () => {
      const pricing = mergePricingSettings(await getLatestPricingRow(), updates);
      await new Promise((resolve, reject) => {
        db.run(
          `INSERT INTO tax_settings (
             nc_state, mecklenburg_local, occupancy,
             nightly_rate, monthly_rate, weekly_rate, cleaning_fee, minimum_nights,
             mecklenburg_sales, mecklenburg_occupancy, updated_at
           ) VALUES (0, 0, 0, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`,
          [
            pricing.nightly_rate,
            pricing.monthly_rate,
            pricing.weekly_rate,
            pricing.cleaning_fee,
            pricing.minimum_nights,
            pricing.mecklenburg_sales,
            pricing.mecklenburg_occupancy,
          ],
          (err) => (err ? reject(err) : resolve()),
        );
      });
      return pricing;
    });
    pricingUpdateQueue = operation.catch(() => {});
    return operation;
  }

  return {
    MAX_NIGHTS,
    validateRequiredTaxUpdate,
    calculateTotalPrice,
    calculateMonthlyPrice,
    calculateWeeklyPrice,
    weeklyDuration,
    monthlyDuration,
    loadRatesFromDB,
    loadTaxSettingsFromDB,
    savePricingSettings,
  };
}

module.exports = { createPricingService };
