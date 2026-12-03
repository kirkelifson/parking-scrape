from collections import Counter
from datetime import date, datetime, timezone
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import sync_baseball as baseball


class ArchiveTests(unittest.TestCase):
    def test_single_season_import_preserves_other_archived_seasons(self):
        with TemporaryDirectory() as root:
            out = Path(root) / 'games.json'
            old = {'id': 'old', 'day': 0, 'source': 'https://ucfknights.com/boxscore/1'}
            new = {'id': 'new', 'day': 1, 'source': 'https://ucfknights.com/boxscore/2'}
            out.write_text(json.dumps({'seasons': {'2025': [old]}}))
            with patch.object(baseball, 'which', return_value=True), \
                    patch.object(baseball, 'fetch', side_effect=[b'', b'{"requestedSeason":{"year":2026},"events":[]}']) as fetch, \
                    patch.object(baseball, 'schedule_rows', return_value=[baseball.ScheduledGame(
                        '2', date(2026, 2, 14), None, 'Siena', [3, 0], 'win', new['source'])]), \
                    patch.object(baseball, 'import_game', return_value=new), \
                    patch.object(baseball, 'verify_home_totals'):
                baseball.main(['--from-year', '2026', '--through-year', '2026',
                               '--cache-dir', root, '--output', str(out)])
            self.assertEqual(fetch.call_count, 2)
            self.assertEqual(json.loads(out.read_text())['seasons'], {'2025': [old], '2026': [new]})

    def test_official_home_filter_does_not_treat_city_as_a_modern_venue(self):
        self.assertTrue(baseball.park_candidate('Orlando, Fla. / John Euliano Park', 2025))
        self.assertTrue(baseball.park_candidate('Orlando, Fla.', 2018))
        self.assertFalse(baseball.park_candidate('Orlando, Fla.', 2025))
        self.assertFalse(baseball.park_candidate('Orlando, Fla. / Other Park', 2018))

    def test_schedule_keeps_same_day_finals_but_not_cancellations_or_away(self):
        cards = []
        events = []
        for game_id, location, name, result in [(1, 'Orlando, Fla. / John Euliano Park', 'vs.', 'Win 3-0'),
                                                (2, 'Orlando, Fla. / John Euliano Park', 'vs.', 'Loss 2-4'),
                                                (3, 'Orlando, Fla. / John Euliano Park', 'vs.', 'Canceled'),
                                                (4, 'Orlando, Fla. / John Euliano Park', 'at', 'Win 2-1')]:
            cards.append(f'<div data-testid="schedule-event-item" data-event-id="{game_id}">'
                         '<strong data-testid="schedule-event-opponent">Siena</strong>'
                         f'<span class="schedule-event-location">{location}</span>'
                         f'<div class="schedule-event-item-result__label">{result}</div>'
                         f'<a href="/boxscore/{game_id}" class="schedule-event-box-score-link">Box Score</a>')
            events.append({'@type': 'Event', 'name': f'UCF {name} Siena', 'eventStatus': 'EventScheduled',
                           'eventSchedule': {'startDate': '2025-02-14', 'startTime': '13:00:00',
                                             'scheduleTimezone': 'America/New_York'}})
        page = ('<title>Baseball 2025 - UCF Athletics</title>' + ''.join(cards) +
                f'<script type="application/ld+json">{json.dumps({"@graph": events})}</script>')
        games = baseball.schedule_rows(page, 2025)
        self.assertEqual([(g.native_id, g.score) for g in games], [('1', [3, 0]), ('2', [2, 4])])

    def test_local_wall_clock_stamp_does_not_apply_dst_offset(self):
        self.assertEqual(baseball.wall_stamp(date(2025, 3, 9), '13:00:00') -
                         baseball.wall_stamp(date(2025, 3, 9)), 13 * 3600)


class BoxTests(unittest.TestCase):
    def test_pdf_checks_date_and_score_before_accepting_first_pitch(self):
        sample = '''2025 UCF Baseball
        Feb 14, 2025 at Orlando, Fla. (John Euliano Park)
        Score by Innings       1   2    R  H  E
        Siena                  2   0    2  3  0
        UCF                    4   X    4  2  0
        Start: 6:39 pm Time: 3:10 Attendance: 2074'''
        day = date(2025, 2, 14)
        periods, first_pitch = baseball.pdf_details(sample, day, [4, 2])
        self.assertEqual(periods, [[4, 2], [None, 0]])
        self.assertEqual(first_pitch, baseball.wall_stamp(day, '18:39:00'))
        self.assertEqual(baseball.pdf_details(sample, day, [5, 2]), (None, None))
        self.assertEqual(baseball.pdf_details(sample, date(2025, 2, 15), [4, 2]), (None, None))
        modern = sample.replace('R  H  E', 'R  H  E  LOB').replace('2  3  0', '2  3  0  1').replace(
            '4  2  0', '4  2  0  2').replace('Start: 6:39 pm Time: 3:10 Attendance: 2074',
                                               'First Pitch: 6:39 PM. Duration:3:10.')
        self.assertEqual(baseball.pdf_details(modern, day, [4, 2]), (periods, first_pitch))

    def test_wmt_box_reconciles_runs_in_ucf_first_order(self):
        sample = '''<h2 class="match-scoreboard__heading">Baseball: Siena at UCF, 02/14/2025</h2>
        <table><tr><th></th><th>1st</th><th>2nd</th><th>R</th><th>H</th><th>E</th></tr>
        <tr><td>Siena</td><td>2</td><td>0</td><td>2</td><td>3</td><td>0</td></tr>
        <tr><td>UCF</td><td>4</td><td>X</td><td>4</td><td>2</td><td>0</td></tr></table>'''
        self.assertEqual(baseball.wmt_periods(sample, date(2025, 2, 14), [4, 2]), [[4, 2], [None, 0]])
        self.assertIsNone(baseball.wmt_periods(sample, date(2025, 2, 14), [5, 2]))
        self.assertIsNone(baseball.wmt_periods(sample, date(2025, 2, 15), [4, 2]))

    def test_unplayed_bottom_is_not_a_scoreless_bottom(self):
        self.assertEqual(baseball.reconcile_periods(['0', '0', 'X'], ['0', '0', '0'], [0, 0]), None)
        self.assertEqual(baseball.reconcile_periods(['0', '1', 'X'], ['0', '0', '0'], [1, 0]),
                         [[0, 0], [1, 0], [None, 0]])

    def test_rejects_unreconciled_or_invalid_innings(self):
        for home, away, score in [(['1'], ['0'], [2, 0]), (['0', '1'], ['X', '0'], [1, 0]),
                                  (['X', '2'], ['0', '0'], [2, 0]), (['1', '2'], ['0'], [3, 0])]:
            with self.subTest(home=home, away=away, score=score):
                self.assertIsNone(baseball.reconcile_periods(home, away, score))

    def test_import_marks_suspended_opener_completion_day_without_an_end_time(self):
        scheduled_day = date(2023, 5, 19)
        game = baseball.ScheduledGame('1127', scheduled_day, None, 'Wichita State', [16, 15],
                                      'win', 'https://ucfknights.com/boxscore/1127')
        wmt = '''<h2 class="match-scoreboard__heading">Baseball: Wichita State at UCF, 05/18/2023</h2>
        <dt>Venue</dt><dd>John Euliano Park</dd>
        <table><tr><th></th><th>1st</th><th>R</th><th>H</th><th>E</th></tr>
        <tr><td>Wichita State</td><td>15</td><td>15</td><td>18</td><td>3</td></tr>
        <tr><td>UCF</td><td>16</td><td>16</td><td>14</td><td>1</td></tr></table>'''
        with patch.object(baseball, 'official_box', return_value=('https://wmt.games/games/1', None, True)), \
             patch.object(baseball, 'fetch', side_effect=[b'', wmt.encode()]):
            row = baseball.import_game(game, [], Path('.'), offline=True)
        assert row is not None
        start_day = date(2023, 5, 18)
        self.assertEqual(row['id'], 'ucf-baseball-1127')
        self.assertEqual(row['day'], baseball.wall_stamp(start_day))
        self.assertEqual(row['kickoff'], baseball.wall_stamp(start_day, '18:00:00'))
        self.assertEqual(row.get('completionDay'), baseball.wall_stamp(scheduled_day))
        self.assertNotIn('final', row)


class SeedTests(unittest.TestCase):
    def test_archive_matches_official_season_home_records(self):
        seed = Path(__file__).with_name('baseball-games.json')
        seasons = json.loads(seed.read_text())['seasons']
        expected = [(28, 9), (26, 9), (23, 12), (11, 3), (15, 11),
                    (18, 14), (21, 13), (21, 9), (19, 13), (19, 9)]
        self.assertEqual(set(seasons), {str(year) for year in range(2017, 2027)})
        ids = set()
        for year, (wins, losses) in zip(range(2017, 2027), expected):
            games = seasons[str(year)]
            self.assertEqual(Counter(g['result'] for g in games), {'win': wins, 'loss': losses})
            self.assertEqual([g['day'] for g in games], sorted(g['day'] for g in games))
            for game in games:
                with self.subTest(id=game['id']):
                    self.assertNotIn(game['id'], ids)
                    ids.add(game['id'])
                    self.assertEqual(game['sport'], 'mens-baseball')
                    self.assertEqual(game['day'] % 86400, 0)
                    self.assertEqual(datetime.fromtimestamp(game['day'], timezone.utc).year, year)
                    self.assertEqual(game['result'], baseball.outcome(game['score']))
                    self.assertRegex(game['source'], r'^https://ucfknights\.com/boxscore/[0-9]+$')
                    periods = game['linescore']['periods']
                    self.assertEqual([sum(v or 0 for v in team) for team in zip(*periods)], game['score'])
                    for inning, (home, away) in enumerate(periods, start=1):
                        self.assertIs(type(away), int)
                        self.assertGreaterEqual(away, 0)
                        if home is None:
                            self.assertEqual(inning, len(periods))
                            self.assertEqual(game['result'], 'win')
                        else:
                            self.assertIs(type(home), int)
                            self.assertGreaterEqual(home, 0)

    def test_suspended_game_keeps_first_play_date_and_unique_identity(self):
        seed = Path(__file__).with_name('baseball-games.json')
        games = json.loads(seed.read_text())['seasons']['2023']
        wichita = [g for g in games if g['opponent'] == 'Wichita State']
        self.assertEqual([g['day'] for g in wichita], [baseball.wall_stamp(date(2023, 5, day))
                                                     for day in (18, 19, 20)])
        self.assertEqual([g['score'] for g in wichita], [[16, 15], [7, 12], [5, 4]])
        self.assertEqual(wichita[0].get('completionDay'), baseball.wall_stamp(date(2023, 5, 19)))
        self.assertNotIn('final', wichita[0])
        self.assertNotIn('completionDay', wichita[1])
        self.assertEqual(wichita[1]['final'], baseball.wall_stamp(date(2023, 5, 19), '23:37:00'))

    def test_doubleheader_recap_order_overrides_duplicate_schedule_times(self):
        seed = Path(__file__).with_name('baseball-games.json')
        games = json.loads(seed.read_text())['seasons']['2021']
        for day, order in [(date(2021, 4, 16), [[6, 0], [5, 2]]),
                           (date(2021, 5, 7), [[6, 3], [1, 11]])]:
            double = [g for g in games if g['day'] == baseball.wall_stamp(day)]
            self.assertEqual([g['score'] for g in double], order)
            self.assertNotIn('scheduled', double[1])
