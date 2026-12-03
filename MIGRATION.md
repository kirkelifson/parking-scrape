# Temporary runbook: move the parking archive from andromeda to ares

This is a one-time PostgreSQL-to-SQLite cutover. Keep the old checkout, job configuration, and PostgreSQL data until the new job is verified. For normal setup, see [the scraper instructions](README.md#run-the-scraper).

## 1. Dump and convert on andromeda

Use a separate copy of the checkout, or place `pg_dump_to_sqlite.py` and `parking_schema.sql` together. A test dump is safe while the old job runs. Before taking the final dump, save and disable the old schedule and let the current poll finish. Adjust the PostgreSQL connection flags to match the old job.

```sh
umask 077
pg_dump -h localhost -U parking -d parking --encoding=UTF8 --data-only --table=public.parking \
  --file="$HOME/parking-final.sql"
python3 pg_dump_to_sqlite.py "$HOME/parking-final.sql" "$HOME/parking-cutover.sqlite"
```

The converter reads only `public.parking`, preserves IDs, counts, and timestamps, and refuses to overwrite an existing output. It also accepts a UTF-8 data-only plain dump (optionally gzipped) or a `pg_dump -Fc` archive; for a custom archive, use `pg_restore` on `PATH` at least as new as the tool that made it. Full plain SQL dumps and dumps made with `--inserts` or `--column-inserts` are rejected.

With the old writer stopped, compare the converted row count with PostgreSQL's `SELECT count(*) FROM public.parking;`. Record the old job's `SHOW TimeZone;` result so the new job can use the same clock.

## 2. Transfer the completed SQLite file

Copy to a new path on ares. Do not replace a live database.

```sh
sha256sum "$HOME/parking-cutover.sqlite"
scp "$HOME/parking-cutover.sqlite" ares:parking-cutover.sqlite
```

## 3. Verify and enable the job on ares

Install the scraper dependencies from the README. Use the transferred database, not `create_database.rb`. Run the check and one poll as the scheduled job's user. Confirm the checksum matches before the poll, SQLite reports `ok`, the row count increases, and the latest timestamp uses the expected clock. If the old job used a timezone other than Orlando, set `TZ` to that timezone before polling and in the new schedule.

```sh
export DB_PATH="$HOME/parking-cutover.sqlite"
sha256sum "$DB_PATH"
sqlite3 "$DB_PATH" 'PRAGMA quick_check; SELECT count(*), max(id) FROM parking;'
LOG_LEVEL=info mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb
sqlite3 "$DB_PATH" 'SELECT count(*) FROM parking; SELECT id, created_at FROM parking ORDER BY id DESC LIMIT 1;'
```

Use the same `DB_PATH` in the scheduler. Verify one scheduled poll, then refresh the replay with `python3 visualization/export.py --db "$DB_PATH"`. If the new job fails and you need to resume the old one, disable the new schedule first; do not leave both polling. Keep the PostgreSQL dump until the cutover is verified.
