#!/usr/bin/env python3
"""Refresh the SQLite UCF home-game archive from ESPN and publish replay JSON."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
from pathlib import Path
import sys
from typing import Optional, Union
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from football_store import load_seasons, publish, read_legacy, save_seasons, transaction

ROOT = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/'
VENUES = {'acrisure bounce house', 'bounce house', 'fbc mortgage stadium',
          'spectrum stadium', 'bright house networks stadium', 'ucf stadium'}
ORLANDO = ZoneInfo('America/New_York')
DAY = 86400
HERE = Path(__file__).resolve().parent
DEFAULT_SEED = HERE / 'football-games.json'
DEFAULT_OUTPUT = HERE / 'data' / 'football-games.json'
DEFAULT_DATABASE = HERE.parent / 'football.sqlite'


def local_stamp(iso):
    """Encode an Orlando wall time on the same naive axis as the parking export."""
    local = datetime.fromisoformat(iso.replace('Z', '+00:00')).astimezone(ORLANDO)
    return int(local.replace(tzinfo=timezone.utc).timestamp())


def final_result(home, away):
    if (home.get('winner') is True) != (away.get('winner') is True):
        return 'win' if home.get('winner') is True else 'loss'
    if home.get('winner') is True:
        return None
    h, a = (team.get('score', {}).get('value') for team in (home, away))
    if all(type(score) in (int, float) and score >= 0 for score in (h, a)):
        return 'win' if h > a else 'loss' if h < a else 'tie'
    return None


def schedule_games(payload):
    games = []
    for event in payload['events']:
        for match in event['competitions']:
            status = match['status']['type']['name']
            if status not in {'STATUS_FINAL', 'STATUS_FINAL_OVERTIME', 'STATUS_SCHEDULED', 'STATUS_IN_PROGRESS', 'STATUS_HALFTIME'}:
                continue
            if match.get('neutralSite') or match.get('venue', {}).get('fullName', '').casefold() not in VENUES:
                continue
            teams = {t['homeAway']: t for t in match['competitors']}
            if str(teams.get('home', {}).get('id')) != '2116' or 'away' not in teams:
                continue
            time = local_stamp(match.get('date') or event['date'])
            team = teams['away']['team']
            game = {'id': str(event['id']), 'day': time // DAY * DAY,
                          'opponent': team.get('location') or team['displayName'],
                          'scheduled': time if match.get('timeValid') is True else None,
                          'attendance': match.get('attendance') or None,
                          'completed': status.startswith('STATUS_FINAL')}
            if game['completed'] and (result := final_result(teams['home'], teams['away'])):
                game['result'] = result
            games.append(game)
    return games


def timed_plays(payload):
    for drive in payload.get('drives', {}).get('previous', []):
        for play in drive.get('plays', []):
            if play.get('wallclock'):
                yield (local_stamp(play['wallclock']), play['period']['number'],
                       play.get('type', {}).get('text'), play.get('clock', {}).get('displayValue'))


def play_timing(payload, scheduled):
    if scheduled is None:
        return {}
    timed = list(timed_plays(payload))
    starts = [t for t, period, kind, _ in timed if period == 1 and kind == 'Kickoff']
    if not starts or not -600 <= min(starts) - scheduled <= 5400:
        return {}  # Missing or implausibly delayed feed timestamps are not reliable anchors.
    kickoff = min(starts)
    result: dict[str, Union[int, list[int]]] = {'kickoff': kickoff}
    if timed:
        last_period = max(period for _, period, _, _ in timed)
        finish = max((t for t, period, kind, clock in timed if period == last_period and period >= 4
                      and (kind == 'End of Game' or clock == '0:00')), default=0)
        if 7200 <= finish - kickoff <= 21600:
            result['final'] = finish
    second = max((t for t, period, _, clock in timed if period == 2 and clock == '0:00'), default=0)
    third = min((t for t, period, kind, _ in timed if period == 3 and kind == 'Kickoff'), default=0)
    if 2700 <= second - kickoff <= 10800 and 600 <= third - second <= 3600:
        result['halftime'] = [second, third]
    return result


def score_int(value):
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and value.isascii() and value.isdecimal():
        return int(value)
    raise ValueError('non-numeric score')


def add_summary(game, payload, *, preserve_timing=False):
    header = payload.get('header', {})
    if header.get('id') is not None and str(header['id']) != game['id']:
        raise ValueError('summary belongs to a different game')
    timing = play_timing(payload, game['scheduled'])
    if not preserve_timing:
        game.update(timing, timing_checked=True)
    matches = header.get('competitions', [])
    teams = {t['homeAway']: t for t in matches[0].get('competitors', [])} if matches else {}
    if str(teams.get('home', {}).get('team', {}).get('id')) != '2116' or 'away' not in teams:
        return False
    try:
        points = [[score_int(line.get('displayValue', line.get('value'))) for line in teams[side]['linescores']]
                  for side in ('home', 'away')]
        totals = [score_int(teams[side]['score']) for side in ('home', 'away')]
    except (KeyError, TypeError, ValueError):
        return False
    if len(points[0]) < 4 or len(points[0]) != len(points[1]) or list(map(sum, points)) != totals:
        return False
    periods = list(zip(*points))
    ends: list[Optional[int]] = [None] * len(periods)
    kickoff = game.get('kickoff', timing.get('kickoff', game['scheduled']))
    final = game.get('final', timing.get('final'))
    if kickoff is not None:
        latest = final or kickoff+21600
        last = kickoff
        plays = list(timed_plays(payload))
        for period in range(1, len(periods)+1):
            marked = [t for t,p,kind,_ in plays if p == period and kind in ('End Period', 'End of Half', 'End of Game')]
            expired = [t for t,p,_,clock in plays if p == period and clock == '0:00'] if period <= 4 else []
            finish = final if period == len(periods) and final else max(marked or expired, default=0)
            if last < finish <= latest and (period == len(periods) or finish < latest):
                ends[period-1] = last = finish
    away = teams['away'].get('team', {}).get('abbreviation') or 'OPP'
    game['linescore'] = {'away': away, 'periods': periods, 'ends': ends}
    return True


def fetch(path):
    request = Request(ROOT + path, headers={'User-Agent': 'citronaut.space/1.0'})
    with urlopen(request, timeout=18) as response:
        return json.load(response)


def seed_archive(destination, seed, *, database=None):
    database = database or destination.with_suffix('.sqlite')
    bundled = read_legacy(seed)
    scores = {g['id']: g['linescore'] for games in bundled.values() for g in games if g.get('linescore')}
    with transaction(database) as conn:
        years = load_seasons(conn) or read_legacy(destination) or bundled
        for games in years.values():
            for game in games:
                if game['completed'] and not game.get('linescore') and game['id'] in scores:
                    game['linescore'] = scores[game['id']]
        save_seasons(conn, years)
    publish(database, destination, str(ORLANDO))


def active_seasons(today):
    if today.month == 1:
        return [today.year - 1]
    return [today.year] if today.month >= 8 else []


def refresh_seasons(years, first, last, *, full, automatic, results_only, scores_only, today):
    active = active_seasons(today)
    if scores_only:
        refresh = []
    elif results_only:
        refresh = [y for y in range(first, last+1) if any(g['completed'] and not g.get('result') for g in years.get(str(y), []))]
    else:
        refresh = [y for y in range(first, last + 1) if full or y in active or (not automatic and str(y) not in years)]

    def season(year):
        payload = fetch(f'teams/2116/schedule?season={year}')
        if payload.get('requestedSeason', {}).get('year') != year or not payload.get('events'):
            raise ValueError(f'ESPN did not return the requested {year} schedule')
        return schedule_games(payload)

    errors = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        if scores_only:
            scores = [(game, pool.submit(fetch, f"summary?event={game['id']}"))
                      for y in range(first, last+1) for game in years.get(str(y), [])
                      if game['completed'] and not game.get('linescore')]
            for game, future in scores:
                try:
                    if not add_summary(game, future.result(), preserve_timing=True):
                        errors.append(f"game {game['id']}: no complete, reconciled quarter scores")
                except (OSError, ValueError, KeyError, TypeError) as error:
                    errors.append(f"game {game['id']}: {error}")
        schedules = {year: pool.submit(season, year) for year in refresh}
        for year, future in schedules.items():
            try:
                games = future.result()
            except (OSError, ValueError, KeyError) as error:
                errors.append(f'{year}: {error}')
                continue
            old = {g['id']: g for g in years.get(str(year), [])}
            if results_only:
                for game in games:
                    previous = old.get(game['id'], {})
                    if previous.get('completed') and not previous.get('result') and game.get('result'):
                        previous['result'] = game['result']
                continue
            pending = []
            received = set()
            for i, game in enumerate(games):
                previous = old.get(game['id'], {})
                received.add(game['id'])
                if previous.get('completed') and not game['completed']:
                    games[i] = previous
                    continue
                if previous.get('completed') and not full:
                    if previous.get('linescore') and (previous.get('timing_checked') or game['scheduled'] is None):
                        games[i] = dict(previous, result=game['result']) if game.get('result') and not previous.get('result') else previous
                        continue
                if previous.get('result') and not game.get('result'):
                    game['result'] = previous['result']
                if previous.get('linescore'):
                    game['linescore'] = previous['linescore']
                if game['completed']:
                    if previous.get('timing_checked'):
                        game.update({key: previous[key] for key in ('kickoff', 'final', 'halftime', 'timing_checked') if key in previous})
                    pending.append((game, pool.submit(fetch, f"summary?event={game['id']}")))
            for game, future in pending:
                try:
                    checked = game.get('timing_checked', False)
                    if not add_summary(game, future.result(), preserve_timing=checked) and not game.get('linescore'):
                        errors.append(f"{year} game {game['id']}: no complete, reconciled quarter scores")
                except (OSError, ValueError, KeyError, TypeError) as error:
                    previous = old.get(game['id'], {})
                    if previous.get('scheduled') == game['scheduled']:
                        game.update({key: previous[key] for key in ('kickoff', 'final', 'halftime') if key in previous})
                    errors.append(f"{year} game {game['id']}: {error}")
            # Don't erase recorded finals if the upstream schedule temporarily drops them.
            games.extend(game for game in old.values() if game['completed'] and game['id'] not in received)
            years[str(year)] = sorted(games, key=lambda g: (g['day'], g['scheduled'] or 0, g['id']))
    return errors


def sync(destination, first, last, full=False, *, database=None, automatic=False,
         results_only=False, scores_only=False, today=None):
    database = database or destination.with_suffix('.sqlite')
    today = today or datetime.now(ORLANDO).date()
    with transaction(database) as conn:
        years = load_seasons(conn) or read_legacy(destination)
        errors = refresh_seasons(years, first, last, full=full, automatic=automatic,
                                 results_only=results_only, scores_only=scores_only, today=today)
        if not years:
            raise RuntimeError('No schedules retrieved; archive left unchanged. ' + '; '.join(errors))
        finalize_timing(years)
        save_seasons(conn, years)
    publish(database, destination, str(ORLANDO))
    games = [g for season in years.values() for g in season]
    print(f'{len(games)} stadium games across {len(years)} seasons; '
          f'{sum("kickoff" in g for g in games)} with timed kickoff, {sum("final" in g for g in games)} with timed finish; '
          f'{sum(g.get("result") == "win" for g in games)} home wins; '
          f'{sum("linescore" in g for g in games)} with quarter scores')
    for error in errors:
        print(error, file=sys.stderr)
    return bool(errors)


def finalize_timing(years):
    games = (game for season in years.values() for game in season)
    for game in games:
        line = game.get('linescore')
        # Some legacy feeds timestamp the opening quarter several hours after
        # scheduled kickoff without a valid first-play anchor. Keep the points,
        # but do not publish that feed's implausible wall clocks as observations.
        if line and not game.get('kickoff') and game['scheduled'] and line['ends'][0]:
            if line['ends'][0]-game['scheduled'] > 2.5*3600:
                line['ends'] = [None] * len(line['periods'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--first', type=int, default=2016)
    today = datetime.now(ORLANDO).date()
    parser.add_argument('--last', type=int, default=today.year)
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--full', action='store_true', help='refresh even previously cached seasons and games')
    modes.add_argument('--automatic', action='store_true', help='update only the active August–January season')
    modes.add_argument('--seed-only', action='store_true', help='initialize or re-export the archive without fetching ESPN')
    modes.add_argument('--backfill-results', action='store_true', help='fill missing results for saved games from schedules only')
    modes.add_argument('--backfill-scores', action='store_true', help='fill missing quarter scores from completed game summaries')
    parser.add_argument('--db', type=Path, help='persistent SQLite archive (beside a custom --output by default)')
    parser.add_argument('--seed', type=Path, default=DEFAULT_SEED, help='bundled or legacy JSON seed')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT, help='generated browser JSON')
    args = parser.parse_args()
    if args.last < args.first:
        parser.error('--last must not precede --first')
    default_db = DEFAULT_DATABASE if args.output.resolve() == DEFAULT_OUTPUT else args.output.with_suffix('.sqlite')
    database = args.db or default_db
    if database.resolve() in {args.output.resolve(), args.seed.resolve()}:
        parser.error('--db must be different from the JSON seed and output')
    database.parent.mkdir(parents=True, exist_ok=True)
    seed_archive(args.output, args.seed, database=database)
    if args.seed_only:
        return False
    return sync(args.output, args.first, args.last, args.full, database=database, automatic=args.automatic,
                results_only=args.backfill_results, scores_only=args.backfill_scores, today=today)


if __name__ == '__main__':
    sys.exit(main())
