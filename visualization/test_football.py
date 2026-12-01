import unittest
from datetime import date
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

from sync_football import local_stamp, main, schedule_games, play_timing, seed_archive, sync


def event(game_id='1', status='STATUS_FINAL', venue='Acrisure Bounce House', known=True, neutral=False):
    return {'id': game_id, 'date': '2025-09-20T19:30Z', 'competitions': [{
        'timeValid': known, 'neutralSite': neutral, 'venue': {'fullName': venue},
        'attendance': 44206, 'status': {'type': {'name': status}}, 'competitors': [
            {'homeAway': 'home', 'id': '2116'}, {'homeAway': 'away', 'id': '153', 'team': {'location': 'North Carolina'}}]}]}


class FootballTests(unittest.TestCase):
    def test_legacy_cli_outputs_migrate_to_separate_databases(self):
        with TemporaryDirectory() as tmp, patch('sync_football.DEFAULT_DATABASE', Path(tmp) / 'shared.sqlite'):
            for name in ('first', 'second'):
                output = Path(tmp) / f'{name}.json'
                season = schedule_games({'events': [event(name, 'STATUS_SCHEDULED')]})
                output.write_text(json.dumps({'seasons': {'2025': season}}))
                argv = ['sync_football.py', '--seed-only', '--output', str(output)]
                with patch.object(sys, 'argv', argv):
                    self.assertFalse(main())
                self.assertEqual(json.loads(output.read_text())['seasons']['2025'], season)
            for name in ('first', 'second'):
                database = Path(tmp) / f'{name}.sqlite'
                self.assertTrue(database.is_file())
                with sqlite3.connect(database) as conn:
                    self.assertEqual(conn.execute('SELECT event_id FROM football_games').fetchall(), [(name,)])

    def test_sqlite_migrates_history_and_upserts_new_games_after_restart(self):
        prior = schedule_games({'events': [event('old-final')]})
        prior[0].update(timing_checked=True, result='win')
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'football-games.json'
            path.write_text(json.dumps({'seasons': {'2025': prior}}))
            database = path.with_suffix('.sqlite')
            first = {'requestedSeason': {'year': 2025}, 'events': [event('new', 'STATUS_SCHEDULED', known=False)]}
            second = {'requestedSeason': {'year': 2025}, 'events': [event('new', 'STATUS_SCHEDULED')]}
            with patch('sync_football.fetch', return_value=first):
                self.assertFalse(sync(path, 2025, 2025, automatic=True, today=date(2025, 10, 1)))
            self.assertTrue(database.is_file())
            path.unlink()  # Simulate a restart without the disposable browser export.
            with patch('sync_football.fetch', return_value=second):
                self.assertFalse(sync(path, 2025, 2025, automatic=True, today=date(2025, 10, 2)))
            with sqlite3.connect(database) as conn:
                games = {event_id: json.loads(payload) for event_id, payload in conn.execute(
                    'SELECT event_id, payload FROM football_games WHERE season = 2025 ORDER BY position')}
            self.assertEqual(games['old-final'], prior[0])
            self.assertEqual(games['new']['scheduled'], local_stamp('2025-09-20T19:30Z'))
            self.assertEqual(set(games), {'new', 'old-final'})
            self.assertEqual(json.loads(path.read_text())['seasons']['2025'], list(games.values()))

    def test_rebuild_seeds_scorecards_into_existing_cache_without_replacing_newer_records(self):
        card = {'away': 'UNC', 'periods': [[7,0],[3,7],[0,7],[7,3]], 'ends': [None]*4}
        older = {'id': 'old', 'completed': True, 'kickoff': 800, 'result': 'win'}
        recent = {'id': 'new', 'completed': True, 'linescore': dict(card, away='BYU')}
        with TemporaryDirectory() as tmp:
            dest, seed = (Path(tmp) / name for name in ('cache.json','bundled.json'))
            dest.write_text(json.dumps({'seasons': {'2025': [older, recent]}}))
            seed.write_text(json.dumps({'seasons': {'2025': [dict(older, kickoff=400, linescore=card),
                                                             dict(recent, linescore=card)]}}))
            seed_archive(dest, seed)
            self.assertEqual(json.loads(dest.read_text())['seasons']['2025'], [dict(older, linescore=card), recent])

    def test_score_backfill_reads_summary_periods_without_overwriting_recorded_kickoff(self):
        prior = schedule_games({'events': [event('ott'), event('no-book', 'STATUS_SCHEDULED')]})
        start = local_stamp('2025-09-20T19:40Z')
        prior[0].update(kickoff=start, final=start+14400, timing_checked=True, result='win')
        payload = {'header': {'id': 'ott', 'competitions': [{'competitors': [
            {'homeAway': 'away', 'team': {'abbreviation': 'UNC'}, 'score': '20',
             'linescores': [{'displayValue': str(p)} for p in [0, 7, 7, 3, 3]]},
            {'homeAway': 'home', 'team': {'id': '2116'}, 'score': '24',
             'linescores': [{'displayValue': str(p)} for p in [7, 3, 0, 7, 7]]}]}]},
            'drives': {'previous': [{'plays': [{'period': {'number': 1}, 'clock': {'displayValue': '0:00'},
                'type': {'text': 'End Period'}, 'wallclock': '2025-09-20T20:20Z'}]}]}}
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'games.json'
            path.write_text(json.dumps({'seasons': {'2025': prior}}))
            with patch('sync_football.fetch', return_value=payload) as fetch:
                self.assertFalse(sync(path, 2025, 2025, scores_only=True))
                self.assertFalse(sync(path, 2025, 2025, scores_only=True))
                fetch.assert_called_once_with('summary?event=ott')
            final, scheduled = json.loads(path.read_text())['seasons']['2025']
        self.assertEqual(final['kickoff'], start)
        self.assertEqual(final['result'], 'win')
        self.assertEqual(final['linescore'], {'away': 'UNC', 'periods': [[7,0], [3,7], [0,7], [7,3], [7,3]],
            'ends': [start+2400, None, None, None, start+14400]})
        self.assertNotIn('linescore', scheduled)

    def test_final_results_use_ucf_home_team_and_ignore_live_scores(self):
        win, loss, tie, live = (event('win'), event('loss', 'STATUS_FINAL_OVERTIME'),
                               event('tie'), event('live', 'STATUS_IN_PROGRESS'))
        win['competitions'][0]['competitors'].reverse()
        win['competitions'][0]['competitors'][1]['winner'] = True
        loss['competitions'][0]['competitors'][1]['winner'] = True
        for team in tie['competitions'][0]['competitors']:
            team['score'] = {'value': 14.0}
        live['competitions'][0]['competitors'][0]['winner'] = True
        games = schedule_games({'events':[win, loss, tie, live, event('unknown')]})
        self.assertEqual([g.get('result') for g in games], ['win', 'loss', 'tie', None, None])

    def test_result_backfill_fetches_schedules_only_and_preserves_saved_timing(self):
        old = schedule_games({'events':[event('older'), event('missing')]})
        old[0].update(timing_checked=True, kickoff=old[0]['scheduled']+300, final=old[0]['scheduled']+12300)
        prior = {'2024':old, '2025':[dict(old[0], result='loss')]}
        updated = event('older')
        updated['competitions'][0]['competitors'][0]['winner'] = True
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'games.json'
            path.write_text(json.dumps({'seasons':prior}))
            payload = {'requestedSeason':{'year':2024}, 'events':[updated, event('not-cached')]}
            with patch('sync_football.fetch', return_value=payload) as fetch:
                self.assertFalse(sync(path, 2024, 2025, results_only=True))
                fetch.assert_called_once_with('teams/2116/schedule?season=2024')
            result = json.loads(path.read_text())['seasons']
        self.assertEqual(result, {'2024':[dict(old[0],result='win'),old[1]], '2025':prior['2025']})

    def test_schedule_excludes_other_venues_and_cancelled_games_without_inventing_tbd_time(self):
        games = schedule_games({'events': [event(), event('2', 'STATUS_CANCELED'), event('3', venue='Camping World Stadium'),
                    event('4', 'STATUS_SCHEDULED', known=False), event('5', neutral=True)]})
        self.assertEqual([g['id'] for g in games], ['1', '4'])
        self.assertEqual(games[0]['scheduled'], local_stamp('2025-09-20T19:30Z'))
        self.assertEqual(games[0]['attendance'], 44206)
        self.assertIsNone(games[1]['scheduled'])

    def test_orlando_clock_applies_daylight_saving_and_moves_night_kickoffs_to_correct_date(self):
        self.assertEqual(local_stamp('2025-11-08T01:15Z') - local_stamp('2025-11-07T20:15Z'), 5 * 3600)
        from datetime import datetime, timezone
        def view(s):
            return datetime.fromtimestamp(local_stamp(s), timezone.utc).strftime('%m-%d %H:%M')
        self.assertEqual(view('2025-11-08T01:15Z'), '11-07 20:15')
        self.assertEqual(view('2025-09-20T19:30Z'), '09-20 15:30')

    def test_timed_feed_uses_actual_kickoff_halftime_and_final_only_when_plausible(self):
        def play(at, period, kind, clock):
            return {'wallclock': '2025-09-20T' + at + 'Z', 'period': {'number': period},
                    'clock': {'displayValue': clock}, 'type': {'text': kind}}
        payload = {'drives': {'previous': [{'plays': [play('19:46:22', 1, 'Kickoff', '15:00'),
                    play('21:18:00', 2, 'End Period', '0:00'), play('21:39:00', 3, 'Kickoff', '15:00'),
                    play('23:10:02', 4, 'End of Game', '0:00')]}]}}
        scheduled = local_stamp('2025-09-20T19:30Z')
        timing = play_timing(payload, scheduled)
        self.assertEqual(timing['kickoff'], local_stamp('2025-09-20T19:46:22Z'))
        self.assertEqual(timing['final'], local_stamp('2025-09-20T23:10:02Z'))
        self.assertEqual(timing['halftime'], [local_stamp('2025-09-20T21:18Z'), local_stamp('2025-09-20T21:39Z')])
        self.assertEqual(play_timing(payload, scheduled - 7200), {})
        self.assertEqual(play_timing({}, scheduled), {})

    def test_autosync_updates_only_the_active_schedule_and_keeps_completed_history(self):
        old = schedule_games({'events': [event('already-final'), event('missing-from-feed')]})
        old[0].update(timing_checked=True, kickoff=old[0]['scheduled'] + 300)
        old[0]['linescore'] = {'away': 'UNC', 'periods': [[7,0]]*4, 'ends': [None]*4}
        old[1].update(timing_checked=True)
        prior = {'2016':old[:1], '2025':old}
        def response(url):
            self.assertEqual(url, 'teams/2116/schedule?season=2025')
            return {'requestedSeason':{'year':2025}, 'events':[
                event('already-final'), event('new', 'STATUS_SCHEDULED', known=False)]}
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'games.json'
            path.write_text(json.dumps({'seasons':prior}))
            with patch('sync_football.fetch', side_effect=response) as fetch:
                self.assertFalse(sync(path, 2016, 2025, automatic=True, today=date(2025,11,10)))
                self.assertEqual(fetch.call_count,1)
            self.assertEqual(path.stat().st_mode & 0o777, 0o644)
            result = json.loads(path.read_text())['seasons']
        self.assertEqual(result['2016'],prior['2016'])
        self.assertEqual({g['id']:g for g in result['2025'] if g['completed']}, {g['id']:g for g in old})
        self.assertIn('new', {g['id'] for g in result['2025']})

    def test_autosync_discovers_new_games_in_the_offseason(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'games.json'
            payload = {'requestedSeason': {'year': 2026}, 'events': [event('new', 'STATUS_SCHEDULED')]}
            with patch('sync_football.fetch', return_value=payload) as fetch:
                self.assertFalse(sync(path, 2016, 2026, automatic=True, today=date(2026,3,10)))
                fetch.assert_called_once_with('teams/2116/schedule?season=2026')
            self.assertEqual(json.loads(path.read_text())['seasons']['2026'][0]['id'], 'new')

    def test_autosync_january_refreshes_both_seasons(self):
        def response(url):
            year = int(url.split('=')[1])
            return {'requestedSeason': {'year': year}, 'events': [event(str(year), 'STATUS_SCHEDULED')]}
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / 'games.json'
            with patch('sync_football.fetch', side_effect=response) as fetch:
                self.assertFalse(sync(path, 2016, 2026, automatic=True, today=date(2026,1,5)))
                self.assertCountEqual([args[0] for args, _ in fetch.call_args_list],
                                      ['teams/2116/schedule?season=2025', 'teams/2116/schedule?season=2026'])
            self.assertEqual(set(json.loads(path.read_text())['seasons']), {'2025', '2026'})

    def test_failed_upstream_refresh_can_restore_the_browser_export_from_sqlite(self):
        with TemporaryDirectory() as tmp:
            path, seed = (Path(tmp) / name for name in ('export.json', 'seed.json'))
            season = schedule_games({'events': [event('saved', 'STATUS_SCHEDULED')]})
            seed.write_text(json.dumps({'seasons': {'2025': season}}))
            seed_archive(path, seed)
            path.unlink()
            with patch('sync_football.fetch', side_effect=OSError('feed unavailable')):
                self.assertTrue(sync(path, 2025, 2025, automatic=True, today=date(2025, 10, 1)))
            self.assertEqual(json.loads(path.read_text())['seasons']['2025'], season)
