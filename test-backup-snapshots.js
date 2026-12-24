"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { DatabaseSync } = require("node:sqlite");
const { start } = require("./server/backup-snapshots");

test("opt-in backups restore committed WAL rows and rotate only their own snapshots", t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "eln-test-"));
  const source = path.join(base, "fixture.db");
  const dir = path.join(base, "snapshots");
  fs.mkdirSync(dir, { mode: 0o700 });
  const db = new DatabaseSync(source);
  t.after(() => { db.close(); fs.rmSync(base, { recursive: true, force: true }); });
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE bookings(id INTEGER, bookingStatus TEXT); CREATE TABLE tax_settings(weekly_rate REAL); INSERT INTO bookings VALUES(1,'confirmed')");
  const env = { BOOKING_BACKUP_DIR: dir, RESERVATIONS_DB_PATH: source, BOOKING_BACKUP_KEEP: "2" };
  assert.equal(start("--schedule", env, () => assert.fail()), undefined);
  assert.deepEqual(fs.readdirSync(dir), []);
  env.BOOKING_BACKUPS_ENABLED = "true";
  assert.throws(() => start("--once", { ...env, BOOKING_BACKUP_DIR: base }));
  if (process.platform !== "win32") {
    fs.chmodSync(dir, 0o755);
    assert.throws(() => start("--once", env));
    fs.chmodSync(dir, 0o700);
  }
  const other = path.join(dir, "unrelated.sqlite");
  fs.writeFileSync(other, "keep");
  const file = start("--once", env);
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
  const restored = new DatabaseSync(file, { readOnly: true });
  try {
    assert.equal(restored.prepare("SELECT bookingStatus FROM bookings WHERE id=1").get().bookingStatus, "confirmed");
  } finally { restored.close(); }
  let tick;
  start("--schedule", env, (f, ms) => { tick = f; assert.equal(ms, 86400000); });
  tick();
  const kept = fs.readdirSync(dir).filter(name => name.startsWith("eln-"));
  assert.equal(kept.length, 2);
  assert.equal(fs.readFileSync(other, "utf8"), "keep");
  db.exec("DROP TABLE tax_settings");
  assert.throws(() => start("--once", env));
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.startsWith("eln-")), kept);
  assert.ok(!fs.readdirSync(dir).some(name => name.endsWith(".partial")));
  assert.equal(db.prepare("SELECT count(*) AS n FROM bookings").get().n, 1);
});
