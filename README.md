# parking-scrape

A ruby script that parses UCF's [parking statistics](http://secure.parking.ucf.edu/GarageCount/).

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
frames Memory Mall. Use the archive calendar or date
field to pick a day, the daily timeline to jump to an hour, the step buttons
for individual observations, and the speed control to change playback rate.

The calendar shows the actual span of the archive, including outages. Playback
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

The local `visualization/football-games.json` cache joins [ESPN's schedule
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

The cached JSON is the persistent archive; keep it when reinstalling or moving
the replay. The incremental sync keeps completed records even if ESPN drops
them from the schedule. Already-checked game summaries are not downloaded
again. Run `python3 visualization/sync_football.py` (Python 3.9+) to refresh
manually and backfill missing seasons. Use `--backfill-scores` for missing
quarter scores, `--backfill-results` for missing outcomes, or `--full` for
an explicit rebuild.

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

The football worker runs on startup and every 24 hours. It refreshes the
active season July–December, completes that same season in January, and
makes no ESPN requests February–June. The web container serves the saved
history even while an update is in progress or ESPN is unavailable. Back up
the `football-cache` volume when migrating hosts; don't remove it with
`docker compose down -v` unless you want to reset to the bundled history.
The browser reads the refreshed cache on reload.

## Continuous integration

GitHub Actions runs on pull requests and pushes to `master`. The checks do
not need scraper credentials, PostgreSQL, or a real parking archive. To run
the same checks locally with Node 24, Python 3.13, the Ruby version in
`.ruby-version`, actionlint, and Docker Compose:

```bash
bundle install
for file in Gemfile *.rb; do ruby -c "$file" || exit 1; done
bundle exec rubocop
npm ci --ignore-scripts
npm run lint
npm run check:syntax
npm test
python3 -m pip install ruff==0.17.6  # Use a virtual environment locally.
ruff check --select E9,F visualization
python3 -m compileall -q visualization
python3 -m unittest discover -s visualization
actionlint
docker compose config --quiet
docker build --check --target replay .
docker build --check --target football .
```

## Usage

* Must have postgresql installed and running, and a browser installed.
* Override `DB_USER`, `DB_PASSWORD`, `DB_HOST`, and `DB_NAME` as needed.

```bash
apt install chromium
git clone https://github.com/kirkelifson/parking-scrape.git
cd parking-scrape
mise install ruby@4.0.10
mise exec ruby@4.0.10 -- ruby -S bundle install
mise exec ruby@4.0.10 -- ruby -S bundle exec ruby create_database.rb
mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb
```

Example debug output:

```
% LOG_LEVEL=debug mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb
D, [2024-11-20T22:36:42.792057 #2275135] DEBUG -- : Name		Available	Total
D, [2024-11-20T22:36:42.814712 #2275135] DEBUG -- : Garage A	1411		1647
D, [2024-11-20T22:36:42.816934 #2275135] DEBUG -- : Garage B	1289		1289
D, [2024-11-20T22:36:42.817739 #2275135] DEBUG -- : Garage C	498		1848
D, [2024-11-20T22:36:42.818679 #2275135] DEBUG -- : Garage D	789		1289
D, [2024-11-20T22:36:42.819378 #2275135] DEBUG -- : Garage H	1331		1331
D, [2024-11-20T22:36:42.819983 #2275135] DEBUG -- : Garage I	1270		1270
```
