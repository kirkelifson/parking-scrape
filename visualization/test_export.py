"""Contract tests for the SQLite-to-JSON exporter (stdlib only)."""
from contextlib import closing
from datetime import datetime, timedelta
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).with_name('export.py')
GARAGES = ['A', 'B', 'C', 'D', 'H', 'I', 'Libra', 'Amelia', 'Parramore']
MONDAY = 1704067200  # 2024-01-01, naive midnight on the numeric UTC axis


class ExportTests(unittest.TestCase):
    def export(self, rows):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            db = root / 'source ?#.sqlite'
            out = root / 'data'
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute('CREATE TABLE parking (id INTEGER PRIMARY KEY, name TEXT, '
                             'available INTEGER, total INTEGER, created_at TEXT)')
                conn.executemany('INSERT INTO parking(name, available, total, created_at) '
                                 'VALUES (?, ?, ?, ?)', rows)
            before = db.read_bytes()
            run = subprocess.run([sys.executable, str(SCRIPT), '--db', str(db), '--out', str(out)],
                                 capture_output=True, text=True)
            self.assertEqual(run.returncode, 0, run.stderr)
            self.assertEqual(db.read_bytes(), before)
            self.assertEqual((out / 'index.json').stat().st_mode & 0o777, 0o644)
            return {p.stem: json.loads(p.read_text()) for p in out.glob('*.json')}

    def test_writes_months_and_index_on_naive_clock(self):
        data = self.export([
            ('Garage A', 9, 10, '2024-02-01 00:16:00'),
            ('Garage A', 8, 10, '2024-01-01T23:59:59.9'),
        ])
        jan = MONDAY + 23 * 3600 + 45 * 60
        feb = MONDAY + 31 * 86400 + 15 * 60
        self.assertEqual(data['2024-01'], [[jan, [2, 10, None, None]] + [None] * 8])
        self.assertEqual(data['2024-02'], [[feb, [1, 10, None, None]] + [None] * 8])
        index = data['index']
        self.assertEqual(index['garages'], GARAGES)
        self.assertEqual(index['months'], [
            {'id': '2024-01', 'first': jan, 'last': jan, 'frames': 1},
            {'id': '2024-02', 'first': feb, 'last': feb, 'frames': 1},
        ])
        self.assertEqual(index['days'], [[MONDAY, 1], [feb - 900, 1]])
        self.assertEqual(index['stats']['rows'], 2)
        self.assertIn(index['recommended'], (jan, feb))

    def test_first_seen_and_campus_coverage_count_only_valid_observations(self):
        index = self.export([
            ('Amelia Garage Out of Service', 9, 10, '2024-01-01T00:00:00'),
            ('Amelia Garage', 11, 10, '2024-01-01T00:15:00'),
            ('Garage A', 8, 10, '2024-01-01T00:15:00'),
            ('Amelia Garage', 10, 10, '2024-01-01T01:12:00'),
            ('Paramore Garage', 0, 10, '2024-01-01T01:13:00'),
            ('Garage A', 9, 10, '2024-01-02T00:00:00'),
        ])['index']
        self.assertEqual(index['firstSeen']['Amelia'], MONDAY+3600)
        self.assertEqual(index['firstSeen']['Parramore'], MONDAY+3600)
        self.assertEqual(index['firstSeen']['A'], MONDAY+900)
        self.assertIsNone(index['firstSeen']['B'])
        self.assertEqual(index['campusDays'], {'main': [[MONDAY,1],[MONDAY+86400,1]], 'downtown': [[MONDAY,1]]})

    def test_garage_coverage_counts_valid_slots_without_inheriting_campus_days(self):
        index = self.export([
            ('Garage A', 10, 10, '2024-01-01T08:00:00'),
            ('Garage A', 9, 10, '2024-01-01T08:05:00'),
            ('Garage A Out of Service', 0, 10, '2024-01-02T08:00:00'),
            ('Garage B', 0, 10, '2024-01-02T08:00:00'),
            ('Garage B', 11, 10, '2024-01-02T08:15:00'),
            ('Garage A', 0, 10, '2024-01-03T08:00:00'),
            ('Garage A', 0, 10, '2024-01-03T08:15:00'),
        ])['index']
        self.assertEqual(index['garageDays'], {
            **dict.fromkeys(GARAGES, []),
            'A': [[MONDAY, 1], [MONDAY + 2 * 86400, 2]],
            'B': [[MONDAY + 86400, 1]],
        })

    def test_aliases_share_series_and_flow_sums_each_direction(self):
        data = self.export([
            ('Garage Libra', 10, 10, '2024-01-01T08:14:59'),
            ('Libra', 7, 10, '2024-01-01T08:15:01'),
            ('Garage Libra', 9, 10, '2024-01-01T08:20:00'),
            ('Garage Libra', 9, 10, '2024-01-01T08:30:00'),
            ('Amelia Garage', 25, 30, '2024-01-01T08:15:00'),
            ('Downtown Campus Amelia Garage', 24, 30, '2024-01-01T08:20:00'),
            ('Paramore Garage', 38, 40, '2024-01-01T08:15:00'),
            ('Downtown Campus Parramore Garage', 37, 40, '2024-01-01T08:20:00'),
            ('Parramore Garage', 36, 40, '2024-01-01T08:25:00'),
            ('  Garage   B ', 18, 20, '2024-01-01T08:15:00'),
            ('junk Garage A', 1, 10, '2024-01-01T08:45:00'),
        ])
        frames = data['2024-01']
        base = MONDAY + 8 * 3600
        self.assertEqual([f[0] for f in frames], [base, base + 900, base + 1800])
        self.assertEqual(frames[1][1:7], [None, [2, 20, None, None]] + [None] * 4)
        self.assertEqual(frames[1][7:], [[1, 10, 3, 2], [6, 30, 1, 0], [4, 40, 2, 0]])
        self.assertEqual(frames[2][7], [1, 10, 0, 0])

    def test_outage_and_invalid_rows_break_only_affected_baselines(self):
        data = self.export([
            ('Garage H', 5, 10, '2024-01-01T08:14:00'),
            ('Garage H Out of Service', 0, 10, '2024-01-01T08:15:00'),
            ('Garage H', -1, 10, '2024-01-01T08:30:00'),
            ('Garage H', 3, 10, '2024-01-01T08:31:00'),
            ('Garage H', 2, 10, '2024-01-01T08:44:00'),
            ('Garage H', 11, 10, '2024-01-01T08:46:00'),
            ('Garage H', 1, 10, '2024-01-01T08:47:00'),
            ('Garage H', 0, 0, '2024-01-01T08:55:00'),
            ('Garage H', 2, -1, '2024-01-01T09:00:00'),
            ('Garage H', 'n/a', 10, '2024-01-01T09:05:00'),
            ('Garage H', 5, 10, '2024-01-01T09:45:00-05:00'),
            ('Garage B', 8, 10, '2024-01-01T08:14:00'),
            ('Garage B', 6, 10, '2024-01-01T08:16:00'),
        ])
        frames = data['2024-01']
        self.assertEqual([f[5] for f in frames], [
            [5, 10, None, None], None, [8, 10, 1, 0], [9, 10, None, None],
        ])
        self.assertEqual(frames[1][2], [4, 10, 2, 0])
        self.assertEqual(data['index']['days'], [[MONDAY, 4]])
        stats = data['index']['stats']
        self.assertEqual((stats['out_of_service'], stats['invalid_counts'], stats['invalid_timestamps']),
                         (1, 5, 1))

    def test_outage_prevents_flow_but_keeps_last_valid_occupancy_in_bin(self):
        data = self.export([
            ('Garage H', 5, 10, '2024-01-01T08:13:00'),
            ('Garage H Out of Service', 0, 10, '2024-01-01T08:14:00'),
            ('Garage H', 3, 10, '2024-01-01T08:16:00'),
        ])
        self.assertEqual([f[5] for f in data['2024-01']], [
            [5, 10, None, None], [7, 10, None, None],
        ])

    def test_capacity_change_is_not_traffic(self):
        data = self.export([
            ('Garage I', 10, 20, '2024-01-01T08:13:00'),
            ('Garage I', 11, 21, '2024-01-01T08:17:00'),
            ('Garage I', 9, 21, '2024-01-01T08:30:00'),
        ])
        self.assertEqual([f[6] for f in data['2024-01']], [
            [10, 20, None, None], [10, 21, None, None], [12, 21, 2, 0],
        ])

    def test_near_full_capacity_flips_are_not_traffic(self):
        data = self.export([
            ('Garage A', 0, 1000, '2024-01-01T08:13:00'),
            ('Garage A', 998, 1000, '2024-01-01T08:15:00'),
            ('Garage A', 990, 1000, '2024-01-01T08:30:00'),
            ('Garage A', 5, 1000, '2024-01-01T08:45:00'),
            ('Garage A', 0, 1000, '2024-01-01T09:00:00'),
        ])
        self.assertEqual([f[1] for f in data['2024-01']], [
            [1000, 1000, None, None], [2, 1000, None, None], [10, 1000, 8, 0],
            [995, 1000, None, None], [1000, 1000, 5, 0],
        ])
        self.assertEqual(data['index']['stats']['reset_jumps'], 2)

    def test_recommends_a_contiguous_active_weekday_morning_with_both_campuses(self):
        rows = []
        for day, hour, samples, downtown in [(1, 8, 2, True), (1, 15, 6, True),
                                             (2, 8, 6, False), (3, 9, 6, True),
                                             (6, 8, 6, True)]:
            start = datetime(2024, 1, day, hour)
            for i in range(samples):
                stamp = (start + timedelta(minutes=i * 15)).isoformat()
                for garage in ['A', 'B', 'C', 'D', 'Amelia'] if downtown else ['A', 'B', 'C', 'D']:
                    rows.append((garage, 80 - i, 100, stamp))
        index = self.export(rows)['index']
        self.assertEqual(index['recommended'], MONDAY + 2 * 86400 + 9 * 3600)

    def test_recommendation_prefers_steady_coverage_over_a_large_jump(self):
        rows = []
        for day in (1, 2):
            for i in range(6):
                stamp = (datetime(2024, 1, day, 9) + timedelta(minutes=i * 15)).isoformat()
                for garage in ('A', 'B', 'C', 'D', 'Parramore'):
                    available = 700 - i * 10
                    if day == 2 and garage == 'A' and i >= 3:
                        available -= 400
                    rows.append((garage, available, 1000, stamp))
        self.assertEqual(self.export(rows)['index']['recommended'], MONDAY + 9 * 3600)


if __name__ == '__main__':
    unittest.main()
