# citronaut.space

A historical replay of [UCF garage availability](https://parking.ucf.edu/resources/garage-availability/) on Main and Downtown campuses. A Ruby scraper records garage counts in SQLite; the browser plays back a static JSON export. Vehicle movements, crowds, and surface-lot occupancy are illustrations, not measurements. [Map sources and credits](visualization/MAP-SOURCES.md).

## Run the scraper

Install Chromium (or Chrome), [mise](https://mise.jdx.dev/), and the SQLite CLI. Run these commands from the checkout as the user that will run the scheduled job:

```sh
mise install ruby@4.0.10  # The required Ruby version is in .ruby-version.
mise exec ruby@4.0.10 -- ruby -S bundle install

export DB_PATH="$PWD/parking.sqlite"
# Only for a new archive; otherwise point DB_PATH at the existing SQLite file.
mise exec ruby@4.0.10 -- ruby -S bundle exec ruby create_database.rb

LOG_LEVEL=info mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb
sqlite3 "$DB_PATH" 'SELECT name, available, total, created_at FROM parking ORDER BY id DESC LIMIT 9;'
```

`parking_scrape.rb` runs one poll, writes it in one transaction, then exits. A failed poll exits nonzero. It does not require PostgreSQL or a database service.

For unattended runs, set the following in the job's environment or in an untracked `.env` in the checkout:

| Setting | Default or use |
| --- | --- |
| `DB_PATH` | `parking.sqlite` beside the scripts. Use an absolute path when overriding it. The job needs write access to the database and its directory. |
| `BROWSER_PATH` | Set to the Chromium or Chrome executable if Ferrum cannot find it. |
| `TZ` | `America/New_York`. Timestamps are stored as local wall time. Keep the time zone consistent for an existing archive. |
| `LOG_LEVEL` | `warn`; use `info` to log each successful poll. |

For example, run the scraper every five minutes from cron. Replace both paths with the checkout path and the result of `command -v mise` on the scraper host:

```cron
*/5 * * * * cd /path/to/checkout && /absolute/path/to/mise exec ruby@4.0.10 -- ruby -S bundle exec ruby parking_scrape.rb >> "$HOME/parking-scraper.log" 2>&1
```

Use SQLite's `.backup` for a live archive instead of copying only the main file while the scraper is writing in WAL mode.

## Export the parking archive

Run the exporter with Python 3.9 or newer on a host that can read the SQLite file. Pass the scraper's database path explicitly; the exporter does not load `.env`.

```sh
python3 visualization/export.py --db "$DB_PATH" --out visualization/data
```

If you use the default database and output paths, `python3 visualization/export.py` is enough. The exporter reads SQLite without writing to it and produces `index.json` and monthly JSON files. Run it separately on a schedule to publish new readings; neither the browser nor the web container runs it.

## Serve the replay

### Local preview

After exporting, run:

```sh
python3 -m http.server 8143 --bind 127.0.0.1 --directory visualization
```

Open <http://127.0.0.1:8143/>. Pick a sport, then a home game with parking history. On Main Campus, **Ballpark** focuses John Euliano Park even on days without a game; players during games are illustrative. Clicking **Downtown** from an earlier date jumps to its first parking reading.

The bundled baseball archive covers the 2017–2026 home seasons. Each game links to its official UCF box score. Pitches, hits, and fielding are illustrative. When playback reaches an inning that UCF scored in, one runner circles the diamond per recorded run; the replay labels estimated inning timing and does not reconstruct actual plays. Rebuild the bundled file from the [UCF season schedules](https://ucfknights.com/sports/baseball/schedule/season/2026), box scores, and ESPN event IDs with `python3 visualization/sync_baseball.py --cache-dir /path/to/baseball-source-cache` (requires Poppler and curl).

### Web server with Docker Compose

1. Install Docker and the Compose plugin. On the web host, put the export files in `visualization/data/` or set `PARKING_DATA_DIR` to an absolute path. The directory must exist before launch and be readable by the container. If the scraper runs elsewhere, transfer the generated JSON, not the parking database or scraper configuration. The exporter creates readable files; for older private exports, run `chmod a+r visualization/data/*.json` (adjust the path if needed).
2. Start and check the stack from the checkout:

   ```sh
   docker compose up -d --build
   curl -fsS http://127.0.0.1:8143/data/index.json -o /dev/null
   docker compose logs --tail=50 replay football basketball
   ```

3. For public access, point the domain at the web host and configure an HTTPS reverse proxy to `127.0.0.1:8143`. Keep the container's published port on loopback. For example, with Caddy on the same host and ports 80 and 443 available:

   ```caddyfile
   citronaut.space {
       reverse_proxy 127.0.0.1:8143
   }
   ```

   Set `REPLAY_PORT` if `8143` is in use, and use that port in the proxy and health check. Do not expose the Python preview server publicly.

Compose runs Nginx and two sports workers. The workers refresh home-game schedules and scores from ESPN at startup and daily, using the `football-cache` and `basketball-cache` volumes. Keep both volumes across upgrades; `docker compose down -v` deletes them. The site uses bundled game data if a worker export is not yet available. Baseball uses the bundled archive; rebuild the replay image after regenerating it.
