# Andromeda → Ares migration handoff

Verified December 1, 2026. The parking writer and `parodybit.net` are on Ares. Andromeda remains online. This handoff records what moved, what still needs a decision, and how to roll back safely.

## Verified cutover

- Ares runs Ubuntu 26.04.1 LTS. The available package updates were applied; no reboot was required. SSH and direct nginx HTTPS were tested over IPv4 and IPv6.
- Andromeda's parking cron was disabled before the final PostgreSQL dump. The dump's SHA-256 matched on Ares. The repository converter restored **5,966,444 rows** to SQLite, with a clean integrity check and matching ID bounds, timestamp bounds, and sampled rows. History starts September 10, 2016. The separate old SQLite file on Andromeda was not the source of truth.
- The Ares clone is pinned at `d41a4cb`. A manual run wrote seven readings, then the first five-minute cron run wrote seven more to the same imported database, for **5,966,458 rows** at the first scheduled verification. Only Ares is scheduled to write. The wrapper sets `DB_PATH` explicitly, uses `America/New_York`, and locks against overlapping runs. Chromium runs as the job user with its sandbox enabled.
- The active nginx configurations for `parodybit.net`, `elifson.com`, `kirkelifson.com`, and `lil.ceo` were installed on Ares and verified directly with matching content and pinned origin certificates, for their apex and `www` names over both address families. Only the Cloudflare apex `parodybit.net` A and AAAA records changed. `www` follows the existing CNAME; `andromeda.parodybit.net` and the other zones were not changed. Public `parodybit.net`, `www.parodybit.net`, `ucantpark.com`, and `citronaut.space` returned HTTP 200 over IPv4 and IPv6. Both existing Ares site configurations and their web roots were left in place.
- Ordinary home website data was copied without overwriting destination files. Other repositories were cloned from GitHub where not already present. Inactive vhosts and their web roots are staged, not enabled.

## Operations and rollback

On Ares, the live scraper clone is `~/parking-scrape`. The run wrapper is `~/andromeda-migration/run-parking.sh`; the working database is `~/andromeda-migration/parking-data/parking.sqlite`. That directory also holds the verified final PostgreSQL dump, its checksum manifest, and the job logs. To verify another scheduled append, inspect `cron.log` and run `python3 ~/andromeda-migration/parking-data/verify.py cron`. For an ongoing SQLite backup use SQLite's online backup API, not a raw copy of a WAL-mode database.

Andromeda retains the frozen PostgreSQL database, the final dump, and the original cron in the private `~/andromeda-migration/parking-final` directory. Do not re-enable the old job after Ares has written data without first stopping the Ares writer and preserving and reconciling the Ares-only rows. Never run both schedules. A web-only rollback does not require moving the database: restore only the apex `parodybit.net` A and AAAA values to the unchanged Andromeda addresses, keeping Cloudflare proxy settings intact.

## Follow-up before retiring Andromeda

1. Inspect privileged crontabs and systemd units on Andromeda for the launch-schedule job or another site writer. The launch-schedule repository was cloned and `launch_schedule.json` is served from Ares, but no matching job was found in the readable schedules. Confirm the intended schedule and output ownership before enabling it on Ares; do not assume it stopped or was migrated.
2. Decide whether to archive the unpublished old-blog work, IRC logs and configuration, shell histories, and local mail. They were not transferred. Do not copy credentials or other users' home data without separate approval.
3. Decide whether to activate the staged inactive domains. Leave DNS and Andromeda running until these decisions are made; validate replacements before retiring the source. Renew the Ares origin certificates before expiry if still in use.
