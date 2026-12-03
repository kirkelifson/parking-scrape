# Setup

## Clone and preview

```sh
git clone https://github.com/kirkelifson/citronaut.space.git
cd citronaut.space
```

The clone includes the replay and sports archives, not the parking database or generated JSON. Use an existing `parking.sqlite` archive, copy an existing replay export into `visualization/data/`, or record a first poll below. A first poll lets you preview current readings; it does not recreate historical data.

With Python 3.9+, export from `parking.sqlite` in the checkout (skip this step if you already have the JSON), then serve the replay:

```sh
python3 visualization/export.py
python3 -m http.server 8143 --bind 127.0.0.1 --directory visualization
```

Open <http://127.0.0.1:8143/>. The exporter reads SQLite without writing to it and creates `index.json` and monthly JSON files. For a database elsewhere, pass `--db /absolute/path/parking.sqlite`; the exporter does not load `.env`. Use `--out` to choose a different output directory.

If a read-only export cannot open a WAL database, make a snapshot in a scratch directory and export from it. Change the journal mode only on the snapshot:

```sh
snapshot="$(mktemp -d)/parking.sqlite"
sqlite3 /absolute/path/parking.sqlite ".backup '$snapshot'"
sqlite3 "$snapshot" 'PRAGMA journal_mode=DELETE;'
python3 visualization/export.py --db "$snapshot"
```

## Record parking data

Install Chrome or Chromium, [mise](https://mise.jdx.dev/), and the SQLite CLI. From the checkout:

```sh
mise install ruby@4.0.10
export PATH="$(mise where ruby@4.0.10)/bin:$PATH"
bundle install
export DB_PATH="$PWD/parking.sqlite"
bundle exec ruby create_database.rb  # Only for a new archive
LOG_LEVEL=info bundle exec ruby parking_scrape.rb
sqlite3 "$DB_PATH" 'SELECT name, available, total, created_at FROM parking ORDER BY id DESC LIMIT 9;'
```

To use an existing archive, set `DB_PATH` to its absolute path and skip initialization. The scraper needs write access to the database and its directory. If Ferrum cannot find Chrome or Chromium, set `BROWSER_PATH` to the executable. Readings use local wall time (`TZ=America/New_York` by default); keep the same time zone when adding to an existing archive. Use SQLite’s `.backup` for live backups, not a copy of the main file in WAL mode.

The scraper runs one poll per invocation and exits nonzero on failure. To collect automatically, run it every five minutes as the same user. Set `DB_PATH`, `BROWSER_PATH` if needed, and `TZ` in the job environment or an untracked `.env` in the checkout. Replace the checkout and Ruby `bin` paths with their absolute paths; the latter comes from the `mise where` command above:

```cron
*/5 * * * * cd /path/to/checkout && PATH=/path/to/ruby/bin:/usr/bin:/bin LOG_LEVEL=info bundle exec ruby parking_scrape.rb >> "$HOME/citronaut.space.log" 2>&1
```

## Deploy with Docker Compose

Place container-readable exports on the web host in `visualization/data/`, or set `PARKING_DATA_DIR` to the absolute path of an existing export directory. If collection runs elsewhere, transfer the JSON, not the SQLite database or scraper configuration. Schedule the parking export separately; Compose does not run it.

```sh
docker compose up -d --build
curl -fsS http://127.0.0.1:8143/data/index.json -o /dev/null
docker compose logs --tail=50 replay football basketball
```

Point an HTTPS reverse proxy at `127.0.0.1:8143`; keep the published port on loopback. Use `REPLAY_PORT` to change it and update the proxy and health check accordingly. The Python preview server is for local use only.

Football and basketball refresh at startup and daily, with bundled data as a fallback. Keep the `football-cache` and `basketball-cache` volumes across upgrades (`docker compose down -v` deletes them).

## Rebuild the baseball archive

Install Poppler and curl, then run:

```sh
python3 visualization/sync_baseball.py --cache-dir /path/to/baseball-source-cache
```

The importer uses [UCF schedules](https://ucfknights.com/sports/baseball/schedule/season/2026), official box scores, and ESPN event IDs. Use a fresh cache directory to refetch source data. Rebuild the replay image to deploy an updated archive. Recorded inning scores are distinct from estimated timing and simulated play.

## Check changes

Use Node 24 and Python 3.13 to match CI. After the Ruby setup above, run the checks for the area you changed:

```sh
npm ci --ignore-scripts
npm run lint && npm run check:syntax && npm test
python3 -m unittest discover -s visualization
bundle exec rubocop && bundle exec ruby test/test_parking_scrape.rb
docker compose config --quiet
```

See [CI](.github/workflows/ci.yml) for the full gate and [map credits](visualization/MAP-SOURCES.md) for map inputs and regeneration notes.
