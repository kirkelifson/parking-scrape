from datetime import date, datetime, timezone
import json
from pathlib import Path
import tempfile
from typing import Any, Optional
import unittest
from unittest.mock import patch

import sync_basketball as basketball


def stamp(iso):
    return int(datetime.fromisoformat(iso).replace(tzinfo=timezone.utc).timestamp())


def match(event_id='123', *, sport_home=True, venue: Optional[str] = 'Addition Financial Arena', neutral=False,
          status='STATUS_FINAL', date='2024-01-09T00:30Z', timed=True):
    event: dict[str, Any] = {'id': event_id, 'date': date}
    teams = [{'id': '2116', 'homeAway': 'home' if sport_home else 'away', 'score': {'value': 61.0}},
             {'id': '53', 'homeAway': 'away' if sport_home else 'home', 'score': {'displayValue': '60'},
              'team': {'location': 'Florida', 'abbreviation': 'FLA'}}]
    event['competitions'] = [dict(event, neutralSite=neutral, timeValid=timed, competitors=teams,
                                  venue={'fullName': venue}, status={'type': {'name': status}})]
    return event


def official(name, location, *, day='2024-01-08', status='EventScheduled'):
    return {'@type': 'Event', 'name': name, 'location': {'name': location},
            'eventSchedule': {'startDate': day}, 'eventStatus': status}


class ScheduleTests(unittest.TestCase):
    def test_prefers_official_venue_with_espn_ids_and_local_dates(self):
        rows = {'@graph': [official('UCF vs. Florida', 'CFE Arena / Orlando, Fla.'),
                           official('UCF vs. Florida', 'The Venue at UCF', day='2024-01-09'),
                           official('UCF vs. Florida', 'UCF Arena', day='2024-01-11', status='EventCancelled')]}
        page = '<script type="application/ld+json">' + json.dumps(rows) + '</script>'
        events = [match(venue='The Venue at UCF'), match('124', date='2024-01-09T18:00Z'),
                  match('125', neutral=True), match('126', sport_home=False),
                  match('127', date='2024-01-10T18:00Z', timed=False, status='STATUS_SCHEDULED'),
                  match('128', date='2024-01-11T18:00Z'), match('129', status='STATUS_CANCELED')]
        games = basketball.schedule_games('womens-basketball', events, basketball.official_events(page))
        self.assertEqual(games, [
            {'id': '123', 'sport': 'womens-basketball', 'day': stamp('2024-01-08T00:00'),
             'opponent': 'Florida', 'scheduled': stamp('2024-01-08T19:30'), 'completed': True,
             'finalScore': [61, 60], 'result': 'win'},
            {'id': '127', 'sport': 'womens-basketball', 'day': stamp('2024-01-10T00:00'),
             'opponent': 'Florida', 'scheduled': None, 'completed': False},
        ])

    def test_official_box_score_repairs_espns_scoreless_memphis_final(self):
        event = match('400911743', date='2017-01-07T19:00Z')
        home, away = event['competitions'][0]['competitors']
        away['team'] = {'location': 'Memphis', 'abbreviation': 'MEM'}
        home['score'] = away['score'] = {'value': 0}
        game, = basketball.schedule_games('womens-basketball', [event], {})
        self.assertEqual(game['finalScore'], [62, 65])
        self.assertEqual(game['result'], 'loss')
        self.assertEqual(game['attendance'], 2316)
        self.assertEqual(game['linescore']['periods'], [[13, 15], [15, 15], [20, 13], [14, 22]])
        self.assertEqual(game['linescore']['ends'], [None] * 4)

    def test_named_neighbors_of_the_arena_do_not_match(self):
        for venue in ('Addition Financial Arena East Practice Court', 'Old UCF Arena'):
            with self.subTest(venue=venue):
                self.assertEqual(basketball.schedule_games('mens-basketball', [match(venue=venue)], {}), [])


def basketball_summary(home, away, lines, plays=(), *, event_id='123'):
    return {'header': {'id': event_id, 'competitions': [{
        'status': {'type': {'name': 'STATUS_FINAL'}},
        'competitors': [
            {'homeAway': 'home', 'team': {'id': '2116'}, 'score': str(home),
             'linescores': [{'displayValue': str(p[0])} for p in lines]},
            {'homeAway': 'away', 'team': {'id': '53', 'abbreviation': 'FLA'}, 'score': str(away),
             'linescores': [{'displayValue': str(p[1])} for p in lines]},
        ],
    }]}, 'plays': plays}


def play(period, clock, text, utc):
    return dict(period={'number': period}, clock={'displayValue': clock}, text=text, wallclock=utc)


def scoring_play(period, clock, home, away, utc=None, **fields):
    return dict(play(period, clock, '', utc), homeScore=home, awayScore=away,
                **({'scoringPlay': True} | fields))


class SummaryTests(unittest.TestCase):
    def test_scoring_snapshots_retain_same_clock_order_and_observed_orlando_time(self):
        game, = basketball.schedule_games('mens-basketball', [match()], {})
        game['finalScore'] = [5, 3]
        plays = [scoring_play(1, '17:00', 2, 0, '2024-01-09T00:34:05Z'),
                 scoring_play(1, '0:00.5', 2, 2, '2024-01-09T01:06Z'),
                 scoring_play(2, '11:12', 2, 2, scoringPlay=False),
                 scoring_play(2, '1:48', 3, 2, '2024-01-09T01:59:41Z'),
                 scoring_play(2, '1:48', 4, 2),
                 scoring_play(2, '1:48', 5, 2, '2024-01-09T02:00:00Z'),
                 scoring_play(2, '0:00', 5, 3, '2024-01-09T02:02:11Z')]
        enriched = basketball.enrich(game, basketball_summary(5, 3, [[2, 2], [3, 1]], plays))
        self.assertEqual(enriched['linescore']['scoring'], [
            [[1020, 2, 0, stamp('2024-01-08T19:34:05')], [0.5, 2, 2, stamp('2024-01-08T20:06')]],
            [[108, 3, 2, stamp('2024-01-08T20:59:41')], [108, 4, 2, None],
             [108, 5, 2, stamp('2024-01-08T21:00')], [0, 5, 3, stamp('2024-01-08T21:02:11')]],
        ])

    def test_ambiguous_progression_disables_only_affected_period(self):
        game, = basketball.schedule_games('mens-basketball', [match()], {})
        game['finalScore'] = [5, 3]
        first_half = [scoring_play(1, '5:11', 2, 0), scoring_play(1, '0:05', 2, 2)]
        issues = {
            'split': [scoring_play(2, '5:59', 3, 3), scoring_play(2, '0:00', 5, 3)],
            'regression': [scoring_play(2, '5:59', 4, 2), scoring_play(2, '0:30', 3, 2),
                           scoring_play(2, '0:10', 3, 3), scoring_play(2, '0:00', 5, 3)],
            'wrong prior': [scoring_play(2, '5:59', 1, 2), scoring_play(2, '0:10', 3, 2),
                            scoring_play(2, '0:05', 3, 3), scoring_play(2, '0:00', 5, 3)],
            'unreconciled end': [scoring_play(2, '5:59', 4, 2), scoring_play(2, '0:00', 4, 3)],
            'missing': [],
            'jumps': [scoring_play(2, '5:59', 5, 2, scoreValue=2), scoring_play(2, '0:00', 5, 3)],
            'clock invalid': [scoring_play(2, '5:99', 5, 2), scoring_play(2, '0:00', 5, 3)],
            'clock reversed': [scoring_play(2, '5:01', 5, 2), scoring_play(2, '5:02', 5, 3)],
            'unflagged correction': [scoring_play(2, '5:59', 5, 2),
                                     scoring_play(2, '1:59', 5, 1, scoringPlay=False),
                                     scoring_play(2, '0:00', 5, 3)],
        }
        for reason, second_half in issues.items():
            with self.subTest(reason=reason):
                result = basketball.enrich(game, basketball_summary(5, 3, [[2, 2], [3, 1]], first_half + second_half))
                self.assertEqual(result['linescore']['periods'], [[2, 2], [3, 1]])
                self.assertEqual(result['linescore']['scoring'], [[[311, 2, 0, None], [5, 2, 2, None]], None])

    def test_timestamps_with_bulk_load_and_clock_regression_do_not_override_real_anchors(self):
        game, = basketball.schedule_games('mens-basketball', [match()], {})
        game['finalScore'] = [8, 3]
        plays = [play(1, '20:00', 'Start game', '2024-01-09T00:30Z'),
                 scoring_play(1, '19:00', 1, 0, '2024-01-09T00:31:20Z'),
                 scoring_play(1, '17:00', 2, 0, '2024-01-09T00:42:12Z'),  # late feed insertion
                 scoring_play(1, '15:00', 2, 1, '2024-01-09T00:36Z'),
                 scoring_play(1, '12:00', 3, 1, '2024-01-09T00:40Z'),
                 scoring_play(1, '8:00', 4, 1, '2024-01-09T00:40Z'),  # same ingest timestamp, different clocks
                 scoring_play(1, '6:00', 5, 1, '2024-01-09T00:45Z'),
                 scoring_play(1, '4:00', 5, 3, '2024-01-09T00:51'),  # no UTC offset
                 scoring_play(1, '3:00', 7, 3, '2024-01-09T01:50Z'),  # after period end
                 play(1, '0:00', 'End of 1st half', '2024-01-09T01:00Z'),
                 scoring_play(2, '5:00', 8, 3, '2024-01-09T01:16Z')]
        result = basketball.enrich(game, basketball_summary(8, 3, [[7, 3], [1, 0]], plays))
        self.assertEqual([p[3] for p in result['linescore']['scoring'][0]], [
            stamp('2024-01-08T19:31:20'), None, stamp('2024-01-08T19:36'), None, None,
            stamp('2024-01-08T19:45'), None, None,
        ])

    def test_men_overtime_only_uses_reported_anchors(self):
        game, = basketball.schedule_games('mens-basketball', [match()], {})
        plays = [play(1, '20:00', 'Start game', '2024-01-09T00:33Z'),
                 play(1, '0:00', 'End of 1st half', '2024-01-09T01:15Z'),
                 play(2, '20:00', 'Start of 2nd half', '2024-01-09T01:32Z'),
                 play(2, '0:00', 'End of 2nd half', '2024-01-09T02:20Z'),
                 play(3, '0:00', 'End of 1st OT', '2024-01-09T02:32Z'),
                 play(3, '0:00', 'End of Game', '2024-01-09T02:38Z')]
        enriched = basketball.enrich(game, basketball_summary(61, 60, [[30, 32], [25, 23], [6, 5]], plays))
        self.assertEqual(enriched['linescore'], {
            'away': 'FLA', 'periods': [[30, 32], [25, 23], [6, 5]],
            'ends': [stamp('2024-01-08T20:15'), stamp('2024-01-08T21:20'), stamp('2024-01-08T21:32')],
        })
        self.assertEqual(enriched['halftime'], [stamp('2024-01-08T20:15'), stamp('2024-01-08T20:32')])
        self.assertEqual(enriched['kickoff'], stamp('2024-01-08T19:33'))
        self.assertEqual(enriched['final'], stamp('2024-01-08T21:32'))

    def test_women_quarters_without_wall_clocks_stay_unknown(self):
        game, = basketball.schedule_games('womens-basketball', [match()], {})
        plays = [play(1, '10:00', 'Start game', '2024-01-10T00:30Z'),
                 play(1, '0:00', 'End of 1st quarter', None)]
        enriched = basketball.enrich(game, basketball_summary(61, 60, [[11, 12], [15, 17], [22, 10], [13, 21]], plays))
        self.assertEqual(enriched['linescore']['ends'], [None] * 4)
        self.assertNotIn('kickoff', enriched)
        self.assertNotIn('halftime', enriched)
        self.assertNotIn('final', enriched)

    def test_mismatched_periods_do_not_replace_schedule_totals(self):
        game, = basketball.schedule_games('mens-basketball', [match()], {})
        for summary in (basketball_summary(61, 60, [[30, 32], [25, 23]]),
                        basketball_summary(58, 60, [[30, 32], [28, 28]])):
            enriched = basketball.enrich(game, summary)
            self.assertEqual(enriched['finalScore'], [61, 60])
            self.assertNotIn('linescore', enriched)
        with self.assertRaisesRegex(ValueError, 'different game'):
            basketball.enrich(game, basketball_summary(61, 60, [], event_id='321'))


class RefreshHistoryTests(unittest.TestCase):
    def recorded_final(self, event_id='123'):
        game, = basketball.schedule_games('mens-basketball', [match(event_id)], {})
        lines = [[2, 2], [1, 0]]
        plays = [play(1, '20:00', 'Start game', '2024-01-09T00:30Z'), scoring_play(1, '2:00', 2, 0),
                 scoring_play(1, '1:00', 2, 2), play(1, '0:00', 'End of 1st half', '2024-01-09T01:00Z'),
                 scoring_play(2, '2:00', 3, 2), play(2, '0:00', 'End of game', '2024-01-09T02:00Z')]
        game.update(finalScore=[3, 2])
        return basketball.enrich(game, basketball_summary(3, 2, lines, plays, event_id=event_id))

    def refresh(self, stored, events, rows, summaries=None, *, full=False):
        page = '<script type="application/ld+json">' + json.dumps({'@graph': rows}) + '</script>'

        def fetch(url):
            if '/summary?event=' in url:
                summary = (summaries or {})[url.split('event=')[-1]]
                if isinstance(summary, OSError):
                    raise summary
                return summary
            if '/schedule/season/' in url:
                return page
            if url.endswith('&seasontype=3'):
                return {'team': {'id': '2116'}, 'events': []}
            return {'team': {'id': '2116'}, 'requestedSeason': {'year': 2024, 'displayName': '2023-24'},
                    'events': [match('999', neutral=True)] if '/womens-' in url else events}

        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            seed.write_text(json.dumps({'seasons': {'2024': stored}}))
            basketball.seed_archive(output, seed, db)
            errors = basketball.sync(output, db, [2024], full=full, get=fetch)
            published = json.loads(output.read_text())

            output.unlink()
            seed.unlink()
            basketball.seed_archive(output, seed, db)
            restarted = json.loads(output.read_text())
            self.assertEqual(restarted, published)
            return restarted['seasons']['2024'], errors

    def test_scoreless_schedule_cannot_overwrite_verified_final_with_incomplete_summary(self):
        previous = self.recorded_final()
        event = match()
        for team in event['competitions'][0]['competitors']:
            team.pop('score')
        for summary, error in [
            (OSError('summary unavailable'), ['2024 mens-basketball 123: summary unavailable']),
            (basketball_summary(0, 0, []), []),
            (basketball_summary(3, 2, []), []),
            (basketball_summary(3, 2, [[2, 2], [1, 0]]), []),
        ]:
            with self.subTest(summary=summary):
                saved, errors = self.refresh([previous], [event], [official('UCF vs. Florida', 'UCF Arena')],
                                             {'123': summary})
                self.assertEqual(errors, error)
                self.assertEqual(saved, [previous])

    def test_incomplete_full_refresh_keeps_verified_scoring(self):
        previous = self.recorded_final()
        event = match()
        home, away = event['competitions'][0]['competitors']
        home['score'], away['score'] = '3', '2'
        saved, errors = self.refresh([previous], [event], [official('UCF vs. Florida', 'UCF Arena')],
                                     {'123': basketball_summary(3, 2, [[2, 2], [1, 0]])}, full=True)
        self.assertEqual(errors, [])
        self.assertEqual(saved, [previous])

    def test_confirmed_score_correction_replaces_incompatible_history(self):
        previous = self.recorded_final()
        for schedule_has_scores in (True, False):
            with self.subTest(schedule_has_scores=schedule_has_scores):
                event = match()
                home, away = event['competitions'][0]['competitors']
                if schedule_has_scores:
                    home['score'], away['score'] = '3', '4'
                else:
                    home.pop('score')
                    away.pop('score')
                saved, errors = self.refresh([previous], [event], [official('UCF vs. Florida', 'UCF Arena')],
                                             {'123': basketball_summary(3, 4, [[2, 2], [1, 2]])})
                self.assertEqual(errors, [])
                game, = saved
                self.assertEqual((game['finalScore'], game['result']), ([3, 4], 'loss'))
                self.assertEqual(game['linescore'], {'away': 'FLA', 'periods': [[2, 2], [1, 2]], 'ends': [None, None]})
                self.assertNotIn('kickoff', game)
                self.assertNotIn('final', game)

    def test_unspecified_venue_keeps_recorded_finals_without_admitting_new_games(self):
        previous = self.recorded_final()
        absent = self.recorded_final('126')
        unnamed = self.recorded_final('127')
        scheduled, = basketball.schedule_games('mens-basketball', [match('125', status='STATUS_SCHEDULED')], {})
        events = [match(), match('124', venue='TBD'), match('125', venue='', status='STATUS_SCHEDULED'),
                  match('127', venue=None)]
        del events[0]['competitions'][0]['venue']
        saved, errors = self.refresh([previous, scheduled, absent, unnamed], events,
                                     [official('UCF vs. Florida', 'Orlando, Fla.')])
        self.assertEqual(errors, [])
        self.assertEqual(saved, [previous, absent, unnamed])

    def test_explicit_reclassification_removes_old_finals(self):
        previous = self.recorded_final()
        city = official('UCF vs. Florida', 'Orlando, Fla.')
        for event, row in [
            (match(sport_home=False, venue=None), city),
            (match(neutral=True, venue=None), city),
            (match(venue='The Venue at UCF'), city),
            (match(), official('UCF vs. Florida', 'The Venue at UCF')),
            (match(status='STATUS_CANCELED', venue=None), city),
            (match(venue=None), official('UCF vs. Florida', 'Orlando, Fla.', status='EventCancelled')),
            (match(venue=None), official('UCF at Florida', 'Orlando, Fla.')),
        ]:
            with self.subTest(event=event, official=row):
                saved, errors = self.refresh([previous], [event], [row])
                self.assertEqual(errors, [])
                self.assertEqual(saved, [])


class ArchiveTests(unittest.TestCase):
    def test_bundled_archive_contains_reconciled_real_scoring_and_fallbacks(self):
        games = {game['id']: game for season in basketball.read_legacy(basketball.DEFAULT_SEED).values()
                 for game in season}
        hofstra = games['401824823']['linescore']['scoring']
        self.assertEqual(hofstra[0][0], [1154, 1, 0, stamp('2025-11-03T20:52:57')])
        self.assertEqual(hofstra[1][-1], [10, 82, 78, stamp('2025-11-03T23:12:59')])
        bethune = games['401826164']['linescore']['scoring']
        self.assertEqual(bethune[0][0], [480, 1, 0, stamp('2025-11-03T18:05:56')])
        self.assertIsNone(bethune[2])
        self.assertEqual(bethune[3][-1], [54, 75, 36, stamp('2025-11-03T19:54:56')])
        self.assertEqual(games['401603411']['linescore']['scoring'][0][0],
                         [1158, 3, 0, stamp('2024-01-10T19:02:43')])
        self.assertEqual(games['400839742']['linescore']['scoring'][2][0], [283, 84, 85, None])
        self.assertIsNone(games['401264311']['linescore']['scoring'][0][0][3])
        self.assertNotIn('scoring', games['400911743']['linescore'])

        covered = 0
        for game in games.values():
            lines = game.get('linescore', {})
            if 'scoring' not in lines:
                continue
            self.assertTrue(game['completed'])
            self.assertEqual(len(lines['scoring']), len(lines['periods']))
            covered += 1
            totals = [0, 0]
            previous_wall = None
            regular = 2 if game['sport'] == 'mens-basketball' else 4
            for i, (points, period) in enumerate(zip(lines['periods'], lines['scoring'])):
                previous = totals
                totals = [totals[0] + points[0], totals[1] + points[1]]
                if period is None:
                    continue
                remaining = 2400 // regular if i < regular else 300
                for clock, home, away, observed in period:
                    self.assertGreaterEqual(remaining, clock)
                    self.assertGreaterEqual(clock, 0)
                    deltas = sorted((home - previous[0], away - previous[1]))
                    self.assertEqual(deltas[0], 0)
                    self.assertIn(deltas[1], (1, 2, 3))
                    if observed is not None:
                        if previous_wall is not None:
                            self.assertGreaterEqual(observed, previous_wall)
                        previous_wall = observed
                    previous, remaining = [home, away], clock
                self.assertEqual(previous, totals)
            self.assertEqual(totals, game['finalScore'])
        self.assertGreaterEqual(covered, 250)

    def test_new_seed_adds_only_matching_timelines_to_an_existing_volume(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            games = [dict(game, linescore={'periods': [[30, 32], [31, 28]], 'away': 'FLA', 'ends': [None, None]})
                     for game in basketball.schedule_games('mens-basketball', [match(str(i)) for i in range(123, 128)], {})]
            archived_rows = [None, [[120, 61, 60, None]]]
            games[3]['linescore']['scoring'] = [None, [[130, 61, 60, None]]]
            seed.write_text(json.dumps({'seasons': {'2024': games}}))
            basketball.seed_archive(output, seed, db)
            seeded: list[dict[str, Any]] = [
                dict(game, opponent='Older label', linescore=dict(game['linescore'], scoring=archived_rows))
                for game in games[:4]]
            seeded[1]['finalScore'] = [62, 60]
            seeded[2]['linescore']['periods'] = [[31, 32], [30, 28]]
            seed.write_text(json.dumps({'seasons': {'2024': seeded}}))
            basketball.seed_archive(output, seed, db)
            games[0]['linescore']['scoring'] = archived_rows
            self.assertEqual(json.loads(output.read_text())['seasons']['2024'], games)

    def test_backfill_uses_only_final_summaries_and_persists_partial_success(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            lines = [[2, 2], [1, 0]]
            games = basketball.schedule_games('mens-basketball', [match(), match('124'),
                                              match('125', status='STATUS_SCHEDULED')], {})
            for game in games[:2]:
                game.update(finalScore=[3, 2], linescore={'periods': lines, 'away': 'FLA', 'ends': [150, 300]},
                            kickoff=100, final=300)
            seed.write_text(json.dumps({'seasons': {'2024': games}}))
            basketball.seed_archive(output, seed, db)
            calls = []

            def fetch(url):
                calls.append(url)
                if url.endswith('summary?event=124'):
                    raise OSError('try again later')
                self.assertTrue(url.endswith('/mens-college-basketball/summary?event=123'))
                return basketball_summary(3, 2, lines, [scoring_play(2, '2:00', 3, 2)])

            self.assertEqual(len(basketball.backfill_scores(output, db, get=fetch)), 1)
            self.assertEqual(len(calls), 2)
            output.unlink()
            basketball.seed_archive(output, seed, db)
            saved = json.loads(output.read_text())['seasons']['2024']
            self.assertEqual(saved[0], dict(games[0], linescore=dict(games[0]['linescore'],
                                                                   scoring=[None, [[120, 3, 2, None]]])))
            self.assertEqual(saved[1:], games[1:])
            calls.clear()
            self.assertEqual(len(basketball.backfill_scores(output, db, get=fetch)), 1)
            self.assertEqual(calls, [basketball.espn_url('mens-basketball', 'summary?event=124')])

    def test_refresh_reopens_sqlite_and_keeps_other_sport_when_upstream_fails(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            women = basketball.schedule_games('womens-basketball', [match('555')], {})[0]
            seed.write_text(json.dumps({'seasons': {'2024': [women]}}))
            basketball.seed_archive(output, seed, db)
            output.unlink()

            def fetch(url):
                if '/womens-' in url:
                    raise OSError('upstream unavailable')
                if '/summary?' in url:
                    return basketball_summary(61, 60, [[30, 32], [31, 28]])
                if '/schedule/season/' in url:
                    rows = {'@graph': [official('UCF vs. Florida', 'UCF Arena')]}
                    return '<script type="application/ld+json">' + json.dumps(rows) + '</script>'
                if url.endswith('&seasontype=3'):
                    return {'team': {'id': '2116'}, 'events': []}
                return {'team': {'id': '2116'}, 'requestedSeason': {'year': 2024, 'displayName': '2023-24'},
                        'events': [match()]}

            errors = basketball.sync(output, db, [2024], get=fetch)
            self.assertTrue(any('womens-basketball' in error for error in errors))
            result = json.loads(output.read_text())
            men, persisted_women = result['seasons']['2024']
            self.assertEqual(men['linescore']['periods'], [[30, 32], [31, 28]])
            self.assertEqual(persisted_women, women)
            output.unlink()
            basketball.seed_archive(output, seed, db)
            self.assertEqual(json.loads(output.read_text()), result)

    def test_conflicting_native_ids_fail_without_replacing_json(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            games = [basketball.schedule_games(sport, [match()], {})[0] for sport in basketball.SPORTS]
            seed.write_text(json.dumps({'seasons': {'2024': games}}))
            with self.assertRaisesRegex(ValueError, 'duplicate ESPN event ID'):
                basketball.seed_archive(output, seed, db)
            self.assertFalse(output.exists())

    def test_active_season_uses_ending_year_without_reopening_past_seasons(self):
        self.assertEqual(basketball.active_seasons(date(2026, 12, 1)), [2027])
        self.assertEqual(basketball.active_seasons(date(2027, 1, 1)), [2027])
        self.assertEqual(basketball.active_seasons(date(2027, 4, 30)), [2027])
        self.assertEqual(basketball.active_seasons(date(2027, 8, 1)), [])
        self.assertEqual(basketball.active_seasons(date(2027, 10, 1)), [2028])

    def test_worker_seeds_before_fetch_and_retries_after_an_outage(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            games = basketball.schedule_games('mens-basketball', [match()], {})
            seed.write_text(json.dumps({'seasons': {'2024': games}}))

            def refresh(path, database, years):
                self.assertEqual(json.loads(path.read_text())['seasons']['2024'], games)
                self.assertEqual(database, db)
                self.assertEqual(years, [2027])
                raise OSError('upstream unavailable')

            with patch.object(basketball, 'sync', side_effect=refresh), \
                    patch.object(basketball, 'sleep', side_effect=KeyboardInterrupt) as pause, \
                    patch.object(basketball, 'active_seasons', return_value=[2027]):
                with self.assertRaises(KeyboardInterrupt):
                    basketball.watch(output, seed, db)
                pause.assert_called_once_with(86400)

    def test_worker_retries_only_active_unbundled_finals(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            games = basketball.schedule_games('mens-basketball',
                                               [match(), match('124'), match('125', date='2023-01-09T00:30Z')], {})
            lines = [[2, 2], [1, 0]]
            for game in games:
                game.update(finalScore=[3, 2], linescore={'periods': lines, 'away': 'FLA', 'ends': [None, None]})
            output.write_text(json.dumps({'seasons': {'2023': games[2:], '2024': games[:2]}}))
            seed.write_text(json.dumps({'seasons': {'2024': games[1:2]}}))
            calls = []

            def fetch(url):
                event_id = url.split('event=')[-1]
                calls.append(event_id)
                if event_id == '123':
                    if calls.count('123') == 1:
                        raise OSError('retry')
                    return basketball_summary(3, 2, lines, [scoring_play(2, '2:00', 3, 2)])
                self.fail(f'worker requested historical or bundled game {event_id}')

            with patch.object(basketball, 'sync', side_effect=OSError('cannot refresh schedules')), \
                    patch.object(basketball, 'active_seasons', return_value=[2024]), \
                    patch.object(basketball, 'sleep', side_effect=[None, None, KeyboardInterrupt]):
                with self.assertRaises(KeyboardInterrupt):
                    basketball.watch(output, seed, db, get_summary=fetch)
            self.assertEqual(calls, ['123', '123'])
            saved = json.loads(output.read_text())['seasons']
            self.assertEqual(saved['2024'][0]['linescore']['scoring'], [None, [[120, 3, 2, None]]])
            self.assertEqual(saved['2024'][1:], games[1:2])
            self.assertEqual(saved['2023'], games[2:])

    def test_worker_seeds_offseason_but_never_calls_upstream(self):
        with tempfile.TemporaryDirectory() as root:
            seed, output, db = (Path(root) / f for f in ('seed.json', 'published.json', 'basketball.sqlite'))
            games = basketball.schedule_games('mens-basketball', [match()], {})
            seed.write_text(json.dumps({'seasons': {'2024': games}}))
            with patch.object(basketball, 'sync') as refresh, \
                    patch.object(basketball, 'backfill_scores') as summaries, \
                    patch.object(basketball, 'active_seasons', return_value=[]), \
                    patch.object(basketball, 'sleep', side_effect=KeyboardInterrupt):
                with self.assertRaises(KeyboardInterrupt):
                    basketball.watch(output, seed, db)
            refresh.assert_not_called()
            summaries.assert_not_called()
            self.assertEqual(json.loads(output.read_text())['seasons'], {'2024': games})
