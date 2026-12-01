"""Persist one record per ESPN home game and publish the replay's static JSON."""
from contextlib import closing, contextmanager
import json
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile


@contextmanager
def transaction(database):
    with closing(sqlite3.connect(database, timeout=30)) as conn, conn:
        conn.execute('PRAGMA foreign_keys = ON')
        # Serialize refreshes so two processes cannot merge from the same stale state.
        conn.execute('BEGIN IMMEDIATE')
        conn.execute('CREATE TABLE IF NOT EXISTS football_seasons (season INTEGER PRIMARY KEY)')
        conn.execute('''CREATE TABLE IF NOT EXISTS football_games (
            season INTEGER NOT NULL REFERENCES football_seasons,
            event_id TEXT NOT NULL,
            position INTEGER NOT NULL,
            payload TEXT NOT NULL,
            PRIMARY KEY (season, event_id)
        )''')
        yield conn


def load_seasons(conn):
    years = {str(year): [] for year, in conn.execute('SELECT season FROM football_seasons ORDER BY season')}
    for year, payload in conn.execute('SELECT season, payload FROM football_games ORDER BY season, position'):
        years[str(year)].append(json.loads(payload))
    return years


def save_seasons(conn, years):
    for year, games in years.items():
        conn.execute('INSERT OR IGNORE INTO football_seasons VALUES (?)', (year,))
        conn.executemany('''INSERT INTO football_games (season, event_id, position, payload) VALUES (?, ?, ?, ?)
            ON CONFLICT (season, event_id) DO UPDATE SET position = excluded.position, payload = excluded.payload
            WHERE football_games.position != excluded.position OR football_games.payload != excluded.payload''',
            ((year, game['id'], i, json.dumps(game, sort_keys=True)) for i, game in enumerate(games)))
        kept = {game['id'] for game in games}
        existing = conn.execute('SELECT event_id FROM football_games WHERE season = ?', (year,)).fetchall()
        conn.executemany('DELETE FROM football_games WHERE season = ? AND event_id = ?',
                         ((year, game_id) for game_id, in existing if game_id not in kept))


def read_legacy(path):
    return json.loads(path.read_text(encoding='utf-8'))['seasons'] if path.exists() else {}


def publish(database, destination, timezone, *, compact_games=False):
    # Project the latest committed snapshot under the same lock used by writers.
    with transaction(database) as conn:
        years = load_seasons(conn)
        if compact_games:
            # One game per line keeps play arrays compact without making the
            # entire generated archive a single line in source control.
            encode = json.JSONEncoder(separators=(',', ':'), sort_keys=True).encode
            seasons = []
            for year, games in years.items():
                records = ',\n'.join('      ' + encode(game) for game in games)
                seasons.append(f'    {encode(year)}: [\n{records}\n    ]')
            text = ('{\n  "seasons": {\n' + ',\n'.join(seasons) + '\n  },\n'
                    f'  "source": "ESPN",\n  "timezone": {encode(timezone)}\n}}\n')
        else:
            text = json.dumps({'source': 'ESPN', 'timezone': timezone, 'seasons': years},
                              indent=2, sort_keys=True) + '\n'
        if destination.exists() and destination.read_text(encoding='utf-8') == text:
            return
        destination.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(mode='w', encoding='utf-8', dir=destination.parent,
                                prefix='.football-games-', delete=False) as stream:
            temp = Path(stream.name)
            try:
                stream.write(text)
                stream.close()
                temp.chmod(0o644)
                temp.replace(destination)
            finally:
                temp.unlink(missing_ok=True)
