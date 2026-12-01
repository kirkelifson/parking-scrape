#!/usr/bin/env python3
"""Export parking.sqlite as static monthly JSON without writing to the database.

Epoch seconds encode the recorded wall clock, not a verified time zone. Flow is
the directional sum of net occupancy changes, not a count of individual cars.
"""
import argparse
from collections import deque
from contextlib import closing
from datetime import datetime, timedelta
from functools import lru_cache
import json
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile
from typing import Optional


HERE = Path(__file__).resolve().parent
GARAGES = ('A', 'B', 'C', 'D', 'H', 'I', 'Libra', 'Amelia', 'Parramore')
EPOCH = datetime(1970, 1, 1)
STEP = 15 * 60
DAY = 24 * 60 * 60
BIN = timedelta(seconds=STEP)
ALIASES = {label.lower(): idx for idx, label in enumerate(GARAGES)}
ALIASES.update({f'garage {label.lower()}': idx for idx, label in enumerate(GARAGES[:7])})
ALIASES.update({label: GARAGES.index('Amelia') for label in
                ('amelia garage', 'downtown campus amelia garage')})
ALIASES.update({label: GARAGES.index('Parramore') for label in
                ('paramore garage', 'parramore garage', 'downtown campus parramore garage')})
Cell = tuple[int, int, Optional[int], Optional[int]]
OUTAGE_SUFFIX = ' out of service'
MORNING_SLOTS = 6


@lru_cache(maxsize=128)
def garage_status(name):
    if not isinstance(name, str):
        return None, False
    label = ' '.join(name.lower().split())
    return ALIASES.get(label.removesuffix(OUTAGE_SUFFIX)), label.endswith(OUTAGE_SUFFIX)


def recorded_time(value):
    # Use a naive epoch so the local machine's timezone never affects the axis.
    if not isinstance(value, str) or len(value) < 16 or value[10] not in 'T ':
        return None
    # Python 3.9's fromisoformat accepts only 3 or 6 fractional digits.
    whole, dot, fraction = value.partition('.')
    if dot:
        if not fraction.isascii() or not fraction.isdigit():
            return None
        value = whole + dot + fraction[:6].ljust(6, '0')
    try:
        stamp = datetime.fromisoformat(value)
    except ValueError:
        return None
    return stamp if stamp.tzinfo is None else None


def write_json(directory, name, payload):
    target = directory / f'{name}.json'
    with NamedTemporaryFile(mode='w', dir=directory, encoding='utf-8', delete=False) as temp:
        path = Path(temp.name)
        try:
            json.dump(payload, temp, separators=(',', ':'))
            temp.write('\n')
            temp.close()
            path.chmod(0o644)
            path.replace(target)
        finally:
            path.unlink(missing_ok=True)


class Recommendation:
    """Select the start of a well-covered 90-minute weekday morning window."""

    def __init__(self):
        self.window = deque(maxlen=MORNING_SLOTS)
        self.best_window = None
        self.fallback = None

    def observe(self, bucket, clock, cells):
        morning = clock.weekday() < 5 and 8 <= clock.hour < 12
        main = sum(cell is not None for cell in cells[:7])
        downtown = sum(cell is not None for cell in cells[7:])
        # Cap each garage's effect so a few large jumps cannot steer the choice.
        activity = sum(min((cell[2] or 0) + (cell[3] or 0), 50)
                       for cell in cells if cell is not None)
        # Prefer a representative opening window, without changing the series.
        jumps = sum(max(cell[2] or 0, cell[3] or 0) > max(100, cell[1] // 3)
                    for cell in cells if cell is not None)
        fallback = (bool(main or downtown), morning and bool(activity), morning,
                    bool(main and downtown), main + downtown, -jumps, activity, bucket)
        if self.fallback is None or fallback > self.fallback:
            self.fallback = fallback
        if not morning:
            self.window.clear()
            return
        if self.window and bucket != self.window[-1][0] + STEP:
            self.window.clear()
        self.window.append((bucket, main, downtown, activity, jumps))
        if len(self.window) != MORNING_SLOTS:
            return
        buckets, main_counts, downtown_counts, volumes, jump_counts = zip(*self.window)
        active_slots = sum(volume > 0 for volume in volumes)
        if min(main_counts) < 4 or active_slots < 3:
            return
        candidate = (min(downtown_counts), min(main_counts),
                     active_slots, -sum(jump_counts), sum(volumes), buckets[0])
        if self.best_window is None or candidate > self.best_window:
            self.best_window = candidate

    def bucket(self):
        best = self.best_window or self.fallback
        return best[-1] if best is not None else None


def export(db, directory):
    directory.mkdir(parents=True, exist_ok=True)
    months = []
    days = {}
    campus_days = {'main': {}, 'downtown': {}}
    garage_days = {garage: {} for garage in GARAGES}
    first_seen: dict[str, Optional[int]] = dict.fromkeys(GARAGES)
    stats = dict.fromkeys(('rows', 'frames', 'valid_rows', 'unknown_names', 'invalid_timestamps',
                           'out_of_service', 'invalid_counts', 'reset_jumps'), 0)
    month = None
    batch = []
    frame_bucket = None
    cells: list[Optional[Cell]] = [None] * len(GARAGES)
    previous: list[Optional[tuple[datetime, int, int]]] = [None] * len(GARAGES)
    recommendation = Recommendation()

    def flush_month():
        if batch:
            write_json(directory, month, batch)
            months.append({'id': month, 'first': batch[0][0], 'last': batch[-1][0],
                           'frames': len(batch)})
            batch.clear()

    def flush_frame():
        nonlocal month
        if frame_bucket is None or all(cell is None for cell in cells):
            return
        bucket = frame_bucket
        clock = EPOCH + timedelta(seconds=bucket)
        frame_month = f'{clock.year:04d}-{clock.month:02d}'
        if frame_month != month:
            flush_month()
            month = frame_month
        batch.append([bucket, *cells])
        day = bucket - bucket % DAY
        days[day] = days.get(day, 0) + 1
        for campus, observed in (('main', cells[:7]), ('downtown', cells[7:])):
            if any(cell is not None for cell in observed):
                counts = campus_days[campus]
                counts[day] = counts.get(day, 0) + 1
        for garage, cell in zip(GARAGES, cells):
            if cell is not None:
                counts = garage_days[garage]
                counts[day] = counts.get(day, 0) + 1
                if first_seen[garage] is None:
                    first_seen[garage] = bucket
        stats['frames'] += 1
        recommendation.observe(bucket, clock, cells)

    with closing(sqlite3.connect(db.resolve().as_uri() + '?mode=ro', uri=True)) as conn:
        rows = conn.execute("SELECT name, available, total, created_at FROM parking "
                            "ORDER BY replace(created_at, ' ', 'T'), id")
        for name, available, total, value in rows:
            stats['rows'] += 1
            idx, outage = garage_status(name)
            if idx is None:
                stats['unknown_names'] += 1
                continue
            stamp = recorded_time(value)
            if stamp is None:
                stats['invalid_timestamps'] += 1
                continue
            bucket = (stamp - EPOCH) // BIN * STEP
            if frame_bucket != bucket:
                flush_frame()
                frame_bucket = bucket
                cells = [None] * len(GARAGES)
            if outage:
                stats['out_of_service'] += 1
                previous[idx] = None
                continue
            if not (type(total) is int and type(available) is int and total > 0
                    and 0 <= available <= total):
                stats['invalid_counts'] += 1
                previous[idx] = None
                continue
            stats['valid_rows'] += 1
            occupied = total - available
            last = previous[idx]
            previous[idx] = stamp, occupied, total
            cell = cells[idx]
            entered, exited = (cell[2], cell[3]) if cell is not None else (None, None)
            # A garage observation more than one bin old is stale.
            if last is not None and total == last[2] and stamp - last[0] <= BIN:
                change = occupied - last[1]
                # The source repeatedly flips Garage A from full to empty in one poll.
                # Drop extreme endpoint-to-endpoint changes from flow, not occupancy.
                if (abs(change) >= 100 and min(occupied, last[1]) * 20 <= total
                        and max(occupied, last[1]) * 20 >= total * 19):
                    stats['reset_jumps'] += 1
                else:
                    entered = (entered or 0) + max(change, 0)
                    exited = (exited or 0) + max(-change, 0)
            cells[idx] = (occupied, total, entered, exited)
    flush_frame()
    flush_month()
    index = {'garages': GARAGES, 'months': months, 'days': list(days.items()),
             'firstSeen': first_seen, 'campusDays': {key:list(counts.items()) for key, counts in campus_days.items()},
             'garageDays': {key:list(counts.items()) for key, counts in garage_days.items()},
             'stats': stats, 'recommended': recommendation.bucket()}
    write_json(directory, 'index', index)
    return index


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--db', type=Path, default=HERE.parent / 'parking.sqlite')
    parser.add_argument('--out', type=Path, default=HERE / 'data')
    args = parser.parse_args()
    index = export(args.db, args.out)
    print(f"Exported {index['stats']['frames']:,} frames in {len(index['months'])} months "
          f"from {index['stats']['rows']:,} SQLite rows to {args.out}")


if __name__ == '__main__':
    main()
