"""Refresh the container's persisted football archive once a day."""
from datetime import datetime
from pathlib import Path
import sqlite3
import sys
from time import sleep

from sync_football import ORLANDO, seed_archive, sync

CACHE = Path('/state/football-games.json')
DATABASE = Path('/state/football.sqlite')
SEED = Path(__file__).with_name('football-games.seed.json')


def main():
    seed_archive(CACHE, SEED, database=DATABASE)
    while True:
        today = datetime.now(ORLANDO).date()
        try:
            errors = sync(CACHE, 2016, today.year, database=DATABASE, automatic=True, today=today)
            if errors:
                print('Football sync finished with upstream errors; retrying in 24 hours.', file=sys.stderr)
        except (OSError, ValueError, RuntimeError, sqlite3.Error) as error:
            print(f'Football sync failed: {error}; retrying in 24 hours.', file=sys.stderr)
        sleep(86400)


if __name__ == '__main__':
    main()
