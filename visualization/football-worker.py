"""Refresh the container's persisted football archive once a day."""
from datetime import datetime
from pathlib import Path
import sys
from time import sleep

from sync_football import ORLANDO, seed_scores, sync

CACHE = Path('/state/football-games.json')
SEED = Path(__file__).with_name('football-games.seed.json')


def main():
    seed_scores(CACHE, SEED)
    while True:
        today = datetime.now(ORLANDO).date()
        if today.month != 1 and today.month < 7:
            print('Offseason; keeping the existing football archive.')
        else:
            try:
                errors = sync(CACHE, 2016, today.year - (today.month == 1), automatic=True, today=today)
                if errors:
                    print('Football sync finished with upstream errors; retrying in 24 hours.', file=sys.stderr)
            except (OSError, ValueError, RuntimeError) as error:
                print(f'Football sync failed: {error}; retrying in 24 hours.', file=sys.stderr)
        sleep(86400)


if __name__ == '__main__':
    main()
