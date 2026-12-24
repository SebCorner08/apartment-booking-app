"use strict";
// Run separately on the same host as the SQLite volume, never in the web request loop.
const fs = require("node:fs");
const path = require("node:path");
const { createHash, randomUUID } = require("node:crypto");
const { DatabaseSync } = require("node:sqlite");

function validate(db) {
  const rows = db.prepare("PRAGMA integrity_check").all();
  if (rows.length !== 1 || rows[0].integrity_check !== "ok") throw Error("Invalid database");
  db.prepare("SELECT id, bookingStatus FROM bookings LIMIT 1").get();
  db.prepare("SELECT weekly_rate FROM tax_settings LIMIT 1").get();
}

function snapshot(env) {
  const source = env.RESERVATIONS_DB_PATH;
  const folder = env.BOOKING_BACKUP_DIR;
  if (!source || !folder || !path.isAbsolute(source) || !path.isAbsolute(folder))
    throw Error("Absolute source and backup directory required");
  const file = fs.realpathSync(source);
  const dir = fs.realpathSync(folder);
  const root = fs.realpathSync(path.resolve(__dirname, ".."));
  const stat = fs.statSync(dir);
  const posixPermissions = process.platform !== "win32";
  const ownershipMatches = !posixPermissions || typeof process.getuid !== "function" || stat.uid === process.getuid();
  const permissionsMatch = !posixPermissions || !(stat.mode & 0o077);
  if (file !== path.resolve(source) || dir !== path.resolve(folder) ||
      !fs.statSync(file).isFile() || !stat.isDirectory() || !permissionsMatch ||
      !ownershipMatches || dir === path.dirname(file) ||
      dir === root || dir.startsWith(root + path.sep))
    throw Error("Use a private dedicated directory outside the application");
  fs.accessSync(dir, fs.constants.W_OK | fs.constants.X_OK);
  const keep = Number(env.BOOKING_BACKUP_KEEP ?? 7);
  if (!Number.isInteger(keep) || keep < 2 || keep > 365) throw Error("Invalid retention");
  const prefix = "eln-" + createHash("sha256").update(file).digest("hex").slice(0, 24) + "-";
  const own = new RegExp("^" + prefix + "[0-9]{13}-[a-f0-9]{32}\\.sqlite$");
  const name = prefix + Date.now() + "-" + randomUUID().replaceAll("-", "") + ".sqlite";
  const temp = path.join(dir, "." + name + ".partial");
  const ready = path.join(dir, name);
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout=5000");
    db.prepare("VACUUM INTO ?").run(temp);
    fs.chmodSync(temp, 0o600);
    const copy = new DatabaseSync(temp, { readOnly: true });
    try { validate(copy); } finally { copy.close(); }
    const fd = fs.openSync(temp, "r+");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temp, ready);
  } finally {
    db.close();
    fs.rmSync(temp, { force: true });
  }
  // Retain the current validated snapshot and the newest previous snapshots.
  const old = fs.readdirSync(dir, { withFileTypes: true })
    .filter(e => e.isFile() && own.test(e.name) && e.name !== name)
    .map(e => e.name).sort().reverse();
  for (const entry of old.slice(keep - 1)) fs.unlinkSync(path.join(dir, entry));
  return ready;
}

function start(mode, env = process.env, schedule = setInterval) {
  if (env.BOOKING_BACKUPS_ENABLED !== "true") return;
  if (!["--once", "--schedule"].includes(mode)) throw Error("Select --once or --schedule");
  function tick() {
    const result = snapshot(env);
    console.log("Booking snapshot verified");
    return result;
  }
  if (mode === "--once") return tick();
  const run = () => {
    try { tick(); } catch { console.error("Booking snapshot failed. Check disk space and configuration."); }
  };
  run();
  return schedule(run, 24 * 60 * 60 * 1000);
}

if (require.main === module) {
  try { start(process.argv[2]); } catch {
    console.error("Booking snapshot failed. Check database, storage and settings.");
    process.exitCode = 1;
  }
}
module.exports = { start };
