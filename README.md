# parking-scrape

A Ruby scraper that records [UCF garage availability](https://parking.ucf.edu/resources/garage-availability/)
in SQLite, with a browser replay of the archive.

## Historical parking replay

The replay is a standalone static site and does not use PostgreSQL or run
the live scraper. From this directory, with `parking.sqlite` present:

```bash
python3 visualization/export.py
python3 -m http.server 8143 --bind 127.0.0.1 --directory visualization
```

Open <http://127.0.0.1:8143/>. The export opens SQLite read-only and writes
monthly chunks under `visualization/data/`; this generated data is ignored by
Git. Choose Main campus or Downtown, then click a garage to zoom in. On a Mac
trackpad, use two fingers to pan, pinch to zoom, and drag or Option-scroll to
orbit. With a mouse, drag to orbit and Shift-drag to pan. Use the wheel to zoom
(Command-scroll on Mac), or the zoom buttons. On Main Campus, the Mall button
frames Memory Mall. Drag the archive timeline or type `YYYY-MM-DD` and press
Enter or **Go** to jump to a day. Playback keeps running while you type and
pauses when you submit a valid date. Use the daily timeline to jump to an hour,
the step buttons for individual observations, and the speed control to change
playback rate.

The archive timeline shows the full date range, including outages. Playback
opens at the recommended, well-covered weekday morning reading, jumps over
slots without any valid observations, and marks each cut. The two timelines
show coverage and inferred activity for the selected campus or garage. Downtown becomes
available with the first valid reading for Amelia or Parramore. When you seek
earlier, the replay switches to Main without moving the selected time and
offers a shortcut to the first Downtown reading. Each garage stays unlit
until its own first reading; later outages are shown as missing, not empty.
Re-run the export if an older `data/index.json` lacks this history metadata.
Recorded timestamps are displayed
without a timezone conversion. Day/night lighting follows that recorded clock.
Mint cars show increases and coral cars show
decreases in sampled occupancy; they are not direct counts of individual
vehicles. Each moving car completes one schematic trip between a map edge and
a garage. Some trips use alternate campus streets. New readings affect
which cars start, not cars already on the road. Full readings stage a short
simulated line outside the garage. Other traffic passes in a clear lane or
takes another route. As spaces open, the front car enters and the rest creep
forward. Queue lengths are not measured. Parked cars are
scattered among representative perimeter stalls on each
deck, with the proportion filled based on the garage's recorded occupancy.
Garage source links are available in
the inspector and in [the map source notes](visualization/MAP-SOURCES.md).
On Main Campus, click **Lots** to cycle through eight surface lots where
simulated cars pull into stalls, park for a while, and back out to leave.
Surface-lot traffic is independent of the recorded garage counts.

### Lake Eola

Click **Eola** in Downtown to see Lake Eola Park, the fountain, and the
surrounding skyline. Illustrated swan boats roam the lake during daytime
rental hours, Tuesday through Sunday, 10 AM–7 PM on the replay clock. They
return to individual slips in waves at dusk and stay moored overnight.

### Downtown expressway

Click **408** on the Downtown map to frame SR 408 and its raised I-4 ramps.
Freeway traffic comes in waves throughout the replay day, with lighter
overnight traffic. It moves a little faster than campus traffic and runs
separately from garage traffic. Some drivers use
the South Street exit. Drivers slow for traffic, signal before moving into a
safe gap, and pass on the left. Campus traffic slows at turns and garage
entrances. Simulated crashes block lanes in stages; use **View
crash** to zoom in while the incident is active. Chopper 2 circles the crash
and flies off the map when it clears. Try September 16, 2025 at 4:15 PM and
play through the reopening. The crashes, freeway counts, and helicopter
flights are illustrations, not historical records.

### Football game days

Use **Home games** to jump to the nearest available reading around kickoff
and zoom to the stadium. The menu includes home-game dates with archive
readings; missing parking intervals are still skipped. The stadium stays on
the map, but players, fans, and tailgates activate only around game time.

The north-end LED scoreboard and the game panel show real quarter scores,
including overtime. Click **View scoreboard** for a close-up. Scores appear
as each period ends, not after every play.
Quarter boundaries are estimated and marked when ESPN's wall clock is missing
or unreliable; the points themselves are not estimated.

The replay joins [ESPN's schedule
and attendance feed](https://site.api.espn.com/apis/site/v2/sports/football/college-football/teams/2116/schedule?season=2025)
with [timed play records](https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=401754640).
The join assumes SQLite's naive clock represents Orlando local time. Source
timestamps are converted to `America/New_York`, including daylight saving.
Where usable play timestamps exist, they anchor kickoff, halftime, and the
finish. Otherwise the replay uses the scheduled kickoff, an estimated halftime
and finish, or no animation if kickoff is TBD. Attendance scales the
illustrated crowd; the on-field animation does not reconstruct actual plays.
Illustrated fireworks launch over the student section only after a confirmed
UCF home win with a timed finish. They are not a record of real fireworks.
After those wins, illustrated fans also walk from the tailgate to Greek Park.
Use **Follow fans** to watch them wait at crosswalks and head to the victory party.

`football.sqlite` is the persistent archive, separate from `parking.sqlite`.
The sync adds new home games and updates existing games by ESPN event ID.
It keeps completed records even if ESPN drops them from the schedule. The
browser reads generated `visualization/data/football-games.json`; it never
opens the database. If that export is missing, the local replay uses the
bundled `visualization/football-games.json`.

Run `python3 visualization/sync_football.py` (Python 3.9+) to refresh manually
and backfill missing seasons. Use `--seed-only` to initialize the database or
regenerate the browser export without contacting ESPN. Use `--backfill-scores`
for missing quarter scores, `--backfill-results` for missing outcomes, or
`--full` to refresh historical seasons too.
If you pass a custom `--output`, the sync keeps its SQLite archive beside
that JSON file unless you set `--db` explicitly.

### Basketball game days

In **Home games**, pick **Men’s basketball** or **Women’s basketball** to jump
to an Addition Financial Arena game with parking history. **Arena** opens a
cutaway of the court. **Watch arrivals** and **Watch exits** jump to the
pedestrian activity when parking readings cover that part of the game day.
Fans walk through the Knights Plaza entrance; there are no basketball
tailgate tents. Illustrated fireworks appear above the arena after a
confirmed UCF home win, using the estimated finish if no finish time was recorded.

[UCF Athletics](https://ucfknights.com/facilities/addition-financial-arena)
lists the venue for both the [men’s](https://ucfknights.com/sports/mens-basketball/schedule)
and [women’s](https://ucfknights.com/sports/womens-basketball/schedule) teams.
The arena board and inspector update from recorded scoring plays where ESPN
provides them. If a play has a game clock but no usable wall clock, its replay
timing is estimated, not its score. Periods with no verified play-by-play fall
back to period-end scores. The table keeps men's halves, women's quarters, and
overtime separate. Playback slows during play-by-play at the arena so scores
stay readable; the speed control still applies. Period and finish times are
labeled when estimated. The players, ball, crowds, and arena lighting are
illustrations, not game footage or eyewitness records. Game days without
parking data are not invented.

`basketball.sqlite` stores both teams’ history separately from football and
parking. The bundled history uses ESPN's schedules and game summaries,
cross-checked against the venue on UCF's schedules. Refresh the active
seasons with `python3 visualization/sync_basketball.py`, or use `--seed-only`
to regenerate `visualization/data/basketball-games.json` without a network.
Use `--backfill-scores` to fetch missing scoring timelines for saved games.
Docker Compose refreshes on startup and daily in the `basketball` service;
keep its `basketball-cache` volume alongside `football-cache` when moving hosts.

### Deploy the replay with Docker Compose

Export the parking archive before deploying, or copy an existing export to
the server. Only the generated JSON is needed on the server; keep
`parking.sqlite` and scraper credentials out of the deployment. Existing
exports created with private permissions need `chmod a+r visualization/data/*.json`.

```bash
docker compose up -d --build
docker compose logs -f football
```

The web container serves `visualization/data/` read-only by default. Set
`PARKING_DATA_DIR` to use another export directory or `REPLAY_PORT` to change
the default localhost port (`8143`). For public access, put an HTTPS reverse
proxy on the server in front of `127.0.0.1:8143`; don't expose Python's local
development server. Refresh the archive export separately as new parking
readings arrive. The stack does not run the Ruby scraper.

The football worker refreshes the current year's schedule at startup and
every 24 hours, including the offseason. In January it also checks the prior
season for late results. On upgrade, it imports the existing JSON from the
`football-cache` volume into `/state/football.sqlite` before syncing. A fresh
volume starts from the bundled history. The worker commits database updates
before replacing the public JSON, so the web container can keep serving the
last good export if ESPN is unavailable. Reload the page to see updates.

Use SQLite's `.backup` command for a live database backup. If you copy
`football.sqlite` or the entire `football-cache` volume directly, stop the
worker and any manual refresh first. Do not delete the volume with
`docker compose down -v` unless you want to reset to the bundled history.
To refresh the running deployment without waiting for the next daily check:

```bash
docker compose exec football python sync_football.py --automatic \
  --db /state/football.sqlite --seed football-games.seed.json --output /state/football-games.json
```

## Continuous integration

GitHub Actions runs on pull requests and pushes to `master`. The checks do
not need scraper credentials, PostgreSQL, or a real parking archive. To run
the same checks locally with Node 24, Python 3.13, the Ruby version in
`.ruby-version`, actionlint, and Docker Compose:

```bash
bundle install
for file in Gemfile *.rb test/*.rb; do ruby -c "$file" || exit 1; done
bundle exec rubocop
bundle exec ruby test/test_parking_scrape.rb
npm ci --ignore-scripts
npm run lint
npm run check:syntax
npm test
python3 -m pip install ruff==0.17.6  # Use a virtual environment locally.
ruff check --select E9,F visualization pg_dump_to_sqlite.py test
python3 -m compileall -q visualization pg_dump_to_sqlite.py test
python3 -m unittest discover -s visualization
python3 -m unittest discover -s test
actionlint
docker compose config --quiet
docker build --check --target replay .
docker build --check --target football .
docker build --check --target basketball .
```

## Run the scraper

Install Chromium and the Ruby version in `.ruby-version`. PostgreSQL is not
needed for scraping. The default database is `parking.sqlite` beside the
scripts; set `DB_PATH` to an absolute path for a scheduled job. Run the job
from the checkout if it uses a `.env` file. New readings use Orlando wall time
(`TZ=America/New_York` by default), stored without a timezone suffix.

```bash
apt install chromium
git clone https://github.com/kirkelifson/parking-scrape.git
cd parking-scrape
mise install ruby@4.0.10
mise exec ruby@4.0.10 -- ruby -S bundle install
# For a fresh archive only; use the converted database when migrating.
mise exec ruby@4.0.10 -- ruby -S bundle exec ruby create_database.rb
LOG_LEVEL=debug mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb
```

Set `BROWSER_PATH` if Ferrum can't find Chromium. The scraper appends a poll
as one transaction and exits nonzero if it can't fetch or save readings. Its
first write enables SQLite WAL mode so later replay exports can run during
scrapes. For backups after scraping starts, use SQLite's `.backup` command
rather than copying just the main file while it is active.

### Move the PostgreSQL archive from andromeda to ares

1. On **andromeda**, keep the existing PostgreSQL scraper checkout unchanged.
   You can test the conversion while it runs: `pg_dump` takes a consistent
   snapshot. For the **final** dump, stop scheduling the old job and let any
   in-flight poll finish first, so readings can't land after the snapshot.
   Run these commands from a separate copy of this checkout (or place
   `pg_dump_to_sqlite.py` and `parking_schema.sql` together). Adjust the
   PostgreSQL connection flags to match the old job:

   ```bash
   umask 077
   pg_dump -h localhost -U parking -d parking --encoding=UTF8 --data-only --table=public.parking \
     --file="$HOME/parking-final.sql"
   python3 pg_dump_to_sqlite.py "$HOME/parking-final.sql" "$HOME/parking-cutover.sqlite"
   ```

   An existing UTF-8 `--data-only` plain dump (optionally gzipped) or a
   `pg_dump -Fc` archive also works. Custom archives require `pg_restore` on
   `PATH` at least as new as the tool that made the archive. Full plain SQL
   dumps and dumps made with `--inserts` or `--column-inserts` are rejected;
   make a fresh dump with the command above. The converter reads only
   `public.parking`, preserves IDs, counts and timestamps, and refuses to
   overwrite the output. Compare the final dump's reported row count with PostgreSQL's
   `SELECT count(*) FROM public.parking;` after the old job stops. Confirm the
   old PostgreSQL session's `SHOW TimeZone;` before setting `TZ` on ares.

2. Transfer only the completed SQLite file to a new path on **ares**, not
   over a live database. For example, if the destination doesn't exist:

   ```bash
   sha256sum "$HOME/parking-cutover.sqlite"
   scp "$HOME/parking-cutover.sqlite" ares:parking-cutover.sqlite
   ```

3. On **ares**, install Chromium and `bundle install` as above. From the
   checkout, confirm the checksum matches and SQLite reports `ok`. Then run
   a single poll as the scheduled job's user. Check that the row count
   increased and the newest timestamp matches the expected clock before
   enabling the schedule.

   ```bash
   export DB_PATH="$HOME/parking-cutover.sqlite"
   sha256sum "$DB_PATH"
   sqlite3 "$DB_PATH" 'PRAGMA quick_check; SELECT count(*), max(id) FROM parking;'
   LOG_LEVEL=info mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb
   sqlite3 "$DB_PATH" 'SELECT count(*) FROM parking; SELECT id, created_at FROM parking ORDER BY id DESC LIMIT 1;'
   ```

   Set the same `DB_PATH` in the scheduler. If the old PostgreSQL job used a
   timezone other than Orlando, set `TZ` to that timezone so new rows follow
   the same clock. To refresh the replay from this database, run
   `python3 visualization/export.py --db "$DB_PATH"`. Keep the PostgreSQL dump
   until the cutover is verified.
