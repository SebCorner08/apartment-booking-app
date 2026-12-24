# Booking snapshots

Disabled by default. Keep disabled in production pending storage sizing, review and separate cutover authorization. This utility performs no automatic restores.

Run `node --experimental-sqlite test-backup-snapshots.js` on Linux with Node 22.12+ to exercise backup, retention and restoration checks using only fabricated data. Run `node --experimental-sqlite test-inventory-recovery.js` to check inventory and pricing after a synthetic restore.

For a private staging trial, use the same host and user as the staging database with the following environment on the separate backup process only.

- `RESERVATIONS_DB_PATH` must be the absolute path to the staging SQLite file.
- `BOOKING_BACKUP_DIR` must be an existing absolute private directory (0700) outside the app tree, separate from the source directory. Use encrypted persistent storage with enough free space for at least one more full copy than the retention count. Do not serve this directory over HTTP.
- `BOOKING_BACKUP_KEEP` defaults to 7 snapshots and accepts 2 to 365. Only completed files matching the utility's source-specific naming pattern are rotated.
- `BOOKING_BACKUPS_ENABLED=true` explicitly opts in.

Run `node --experimental-sqlite server/backup-snapshots.js --once` for one validated snapshot. For daily backups run one supervised instance with `--schedule` instead. It runs immediately on start and every 24 hours thereafter. Avoid concurrent runs. Monitor errors, free space and the age of the newest snapshot. Restarts create extra snapshots and shorten the time covered. Stop the process to disable scheduling.

A backup on the same disk cannot protect against disk loss. Arrange a separate encrypted offsite copy before relying on this for disaster recovery. To rehearse recovery, copy a verified snapshot to a new isolated private location, check SQLite integrity and compare expected booking, hold and pricing records with outbound services disabled. Never replace a running database or reuse its WAL sidecars. Reconcile subsequent payment and reservation changes before any separately approved production restore.
