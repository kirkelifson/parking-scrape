#!/usr/bin/env python3
"""Curate UCF arena basketball games from UCF Athletics and ESPN."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
import json
from pathlib import Path
import re
import sqlite3
import sys
from time import sleep
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from football_store import load_seasons, publish, read_legacy, save_seasons, transaction

SPORTS = ('mens-basketball', 'womens-basketball')
ESPN_ROOT = 'https://site.api.espn.com/apis/site/v2/sports/basketball/'
UCF_SCHEDULE = 'https://ucfknights.com/sports/{sport}/schedule/season/{label}'
ORLANDO = ZoneInfo('America/New_York')
DAY = 86400
FIRST_SEASON = 2016  # 2015–16: the first season of NCAA women's quarters.
HERE = Path(__file__).resolve().parent
DEFAULT_SEED = HERE / 'basketball-games.json'
DEFAULT_OUTPUT = HERE / 'data' / 'basketball-games.json'
DEFAULT_DATABASE = HERE.parent / 'basketball.sqlite'
VENUES = re.compile(r'(?:^|/)\s*(?:addition financial arena|cfe arena|ucf arena)'
                    r'(?:\s*\(Orlando,\s*(?:Fla\.?|FL)\)|,\s*Orlando,\s*(?:Fla\.?|FL))?\s*(?=$|/)', re.I)
FINALS = {'STATUS_FINAL', 'STATUS_FINAL_OVERTIME'}
PLAYABLE = FINALS | {'STATUS_SCHEDULED', 'STATUS_IN_PROGRESS', 'STATUS_HALFTIME', 'STATUS_END_PERIOD'}
ESPN_REMOVED = {'STATUS_CANCELED', 'STATUS_CANCELLED', 'STATUS_POSTPONED'}
OFFICIAL_REMOVED = {'EventCancelled', 'EventPostponed', 'EventMovedOnline'}
UNSPECIFIED_VENUES = {'', 'orlando', 'orlandofla', 'orlandofl', 'tba', 'tbd', 'tobeannounced', 'tobedetermined'}
UPSTREAM_ERRORS = (OSError, ValueError, KeyError, TypeError, AttributeError)
ARCHIVE_ERRORS = (OSError, ValueError, RuntimeError, sqlite3.Error)


def local_stamp(iso):
    value = datetime.fromisoformat(iso.replace('Z', '+00:00'))
    if value.tzinfo is None:
        raise ValueError('expected an offset on ESPN timestamp')
    return int(value.astimezone(ORLANDO).replace(tzinfo=timezone.utc).timestamp())


def official_events(html):
    rows = defaultdict(list)
    for data in re.findall(r'<script\b[^>]*\btype=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.S):
        for event in json.loads(data).get('@graph', []):
            if event.get('@type') != 'Event' or not event.get('name', '').startswith(('UCF vs. ', 'UCF at ')):
                continue
            day = event.get('eventSchedule', {}).get('startDate')
            if day:
                rows[date.fromisoformat(day)].append(event)
    if not rows:
        raise ValueError('UCF schedule contains no dated events')
    return rows


def name_key(name):
    return re.sub(r'[^a-z0-9]', '', re.sub(r'#\d+(?:/\d+)?\s*', '', name.casefold()))


def official_match(rows, team, unique):
    names = {name_key(team.get(key, '')) for key in ('location', 'displayName', 'shortDisplayName', 'abbreviation')}
    names.discard('')
    matches = [row for row in rows if name_key(row['name'].split(' ', 2)[-1]) in names]
    if len(matches) == 1:
        return matches[0]
    # Single UCF game on both schedules: spelling/abbreviation can disagree.
    return rows[0] if unique and len(rows) == 1 else {}


def score(value):
    if isinstance(value, dict):
        return score(value.get('value', value.get('displayValue')))
    if type(value) in (float, int) and 0 <= value <= 999 and int(value) == value:
        return int(value)
    if isinstance(value, str) and value.isascii() and value.isdecimal() and len(value) <= 3:
        return int(value)
    return None


def final_score(game, totals):
    if None not in totals and totals[0] != totals[1]:
        game['finalScore'] = totals
        game['result'] = 'win' if totals[0] > totals[1] else 'loss'


def schedule_games(sport, events, official, *, excluded=None):
    # Positive arena matches are the only new records. Track definite exclusions
    # separately so missing evidence is not treated as a relocation.
    if excluded is None:
        excluded = set()
    matches = [(event, match, local_stamp(match.get('date') or event['date']))
               for event in events for match in event['competitions']]
    counts = Counter(stamp // DAY for _, _, stamp in matches)
    games = []
    for event, match, stamp in matches:
        event_id = str(event['id'])
        status = (match.get('status') or {}).get('type', {}).get('name')
        if status in ESPN_REMOVED or match.get('neutralSite') is True:
            excluded.add(event_id)
            continue
        teams = {team['homeAway']: team for team in match['competitors']}
        home_id = str(teams.get('home', {}).get('id') or '')
        away = teams.get('away', {})
        if (home_id and home_id != '2116') or str(away.get('id')) == '2116':
            excluded.add(event_id)
            continue
        team = away.get('team') or {}
        day = stamp // DAY
        local_date = datetime.fromtimestamp(day * DAY, timezone.utc).date()
        row = official_match(official.get(local_date, []), team, counts[day] == 1)
        if row.get('eventStatus') in OFFICIAL_REMOVED or row.get('name', '').startswith('UCF at '):
            excluded.add(event_id)
            continue
        # Many official rows say only "Orlando, Fla.". That establishes city,
        # not arena; otherwise the official named venue takes precedence.
        location = ((row.get('location') or {}).get('name') or '').strip()
        venue = (match.get('venue') or {}).get('fullName') or ''
        if name_key(location) not in UNSPECIFIED_VENUES:
            venue = location
        if name_key(venue) in UNSPECIFIED_VENUES:
            continue
        if not VENUES.search(venue):
            excluded.add(event_id)
            continue
        opponent = team.get('location') or team.get('displayName')
        if status not in PLAYABLE or home_id != '2116' or not opponent:
            continue
        if not event_id.isascii() or not event_id.isdecimal():
            raise ValueError(f'invalid ESPN event ID: {event_id}')
        game = {'sport': sport, 'id': event_id, 'day': day * DAY,
                'opponent': opponent,
                'scheduled': stamp if match.get('timeValid') is True else None,
                'completed': status in FINALS}
        if attendance := score_attendance(match.get('attendance')):
            game['attendance'] = attendance
        if game['completed']:
            final_score(game, [score(teams[side].get('score')) for side in ('home', 'away')])
            if sport == 'womens-basketball' and event_id == '400911743' and 'finalScore' not in game:
                # ESPN publishes a 0–0 final for this game. The official visiting-team
                # box score reports attendance and reconciled quarters, but no wall clocks:
                # https://gotigersgo.com/sports/womens-basketball/stats/2016-17/ucf/boxscore/10177
                final_score(game, [62, 65])
                game['attendance'] = 2316
                game['linescore'] = {'away': 'MEM', 'periods': [[13, 15], [15, 15], [20, 13], [14, 22]],
                                     'ends': [None] * 4}
        games.append(game)
    return games


def score_attendance(value):
    return value if type(value) is int and value > 0 else None


PERIOD_END = re.compile(r'end of (?:[0-9]+(?:st|nd|rd|th) )?(?:half|quarter|ot|overtime|period)\Z')
PERIOD_START = re.compile(r'start (?:of )?[0-9]+(?:st|nd|rd|th) (?:half|quarter|period)\Z')
PLAY_CLOCK = re.compile(r'([0-9]{1,2}):([0-5][0-9])(?:\.([0-9]{1,3}))?\Z')
# Play logging can lag the game clock slightly, but not by minutes.
SCORING_CLOCK_SLACK = 15


def remaining_seconds(play):
    value = (play.get('clock') or {}).get('displayValue')
    parsed = PLAY_CLOCK.fullmatch(value) if isinstance(value, str) else None
    if parsed is None:
        return None
    minutes, seconds, fraction = parsed.groups()
    whole = int(minutes) * 60 + int(seconds)
    return whole + float(f'0.{fraction}') if fraction and int(fraction) else whole


def play_stamp(play):
    try:
        return local_stamp(play.get('wallclock'))
    except (TypeError, ValueError, AttributeError, OverflowError):
        return None


def observed_timing(game, plays, regulation, count):
    ends = [None] * count
    scheduled = game['scheduled']
    if scheduled is None:
        return {}, ends
    starts, endings = defaultdict(set), defaultdict(set)
    game_ends = set()
    length = 40 // regulation
    for play in plays:
        period = (play.get('period') or {}).get('number')
        if type(period) is not int or not 1 <= period <= count or not play.get('wallclock'):
            continue
        stamp = play_stamp(play)
        if stamp is None or not scheduled - 300 <= stamp <= scheduled + 21600:
            continue
        text = (play.get('text') or '').strip().casefold()
        clock = (play.get('clock') or {}).get('displayValue')
        if clock in {f'{length}:00', f'{length}:00.0'} and (
            (text == 'start game' and period == 1) or PERIOD_START.fullmatch(text)
        ):
            starts[period].add(stamp)
        if clock in {'0:00', '0:00.0'}:
            if PERIOD_END.fullmatch(text):
                endings[period].add(stamp)
            if text == 'end of game' and period == count:
                game_ends.add(stamp)

    timing = {}
    if len(starts[1]) == 1:
        start, = starts[1]
        if start <= scheduled + 5400:
            timing['kickoff'] = start
    # Minimum elapsed game-clock time is a plausibility check, not a time estimate.
    previous = timing.get('kickoff', scheduled - 300)
    minimum = 0
    for i in range(count):
        minimum += (length if i < regulation else 5) * 60
        candidates = endings[i + 1] or (game_ends if i == count - 1 else set())
        if len(candidates) == 1:
            stamp, = candidates
            if stamp >= previous + minimum:
                ends[i] = previous = stamp
                minimum = 0
    if ends[-1] is not None:
        timing['final'] = ends[-1]
    half_period = regulation // 2
    half_end = ends[half_period - 1]
    if half_end is not None and len(starts[half_period + 1]) == 1:
        restart, = starts[half_period + 1]
        next_end = ends[half_period]
        if 300 <= restart - half_end <= 3600 and (next_end is None or restart < next_end):
            timing['halftime'] = [half_end, restart]
    return timing, ends


def scoring_timeline(game, plays, regulation, periods, timing, ends):
    by_period = defaultdict(list)
    for play in plays:
        period = (play.get('period') or {}).get('number')
        if type(period) is int and 1 <= period <= len(periods):
            by_period[period - 1].append(play)

    scheduled = game['scheduled']
    earliest = timing.get('kickoff', game['day'] if scheduled is None else scheduled - 300)
    latest = timing.get('final', (game['day'] + DAY if scheduled is None else scheduled) + 21600)
    initial = (0, 0)
    scoring = []
    for i, points in enumerate(periods):
        official = (initial[0] + points[0], initial[1] + points[1])
        previous = initial
        length = remaining = (40 // regulation if i < regulation else 5) * 60
        rows = []
        for play in by_period[i]:
            home, away = score(play.get('homeScore')), score(play.get('awayScore'))
            is_score = play.get('scoringPlay') is True
            if not is_score and ((home, away) == previous or home is None or away is None):
                continue
            clock = remaining_seconds(play)
            if not is_score or home is None or away is None or clock is None or not 0 <= clock <= remaining:
                break
            unchanged, change = sorted((home - previous[0], away - previous[1]))
            if (unchanged != 0 or not 1 <= change <= 3
                    or ('scoreValue' in play and score(play['scoreValue']) != change)):
                break
            rows.append([clock, home, away, play_stamp(play)])
            remaining, previous = clock, (home, away)
        else:
            if rows and previous == official:
                start = max([earliest] + [end for end in ends[:i] if end is not None])
                if i == regulation // 2 and 'halftime' in timing:
                    start = max(start, timing['halftime'][1])
                deadline = min([latest] + [end for end in ends[i:] if end is not None])
                check_scoring_anchors(rows, start, deadline, length)
                scoring.append(rows)
                earliest = max((row[3] for row in rows if row[3] is not None), default=earliest)
                initial = official
                continue
        scoring.append(None)
        initial = official  # The next period starts at the reconciled official score.
    return scoring


def check_scoring_anchors(rows, start, end, length):
    """Keep only plausible, unambiguous observed times; never move a timestamp."""
    slack = SCORING_CLOCK_SLACK
    clock_spans = defaultdict(list)
    for clock, _, _, stamp in rows:
        if stamp is not None:
            clock_spans[stamp].append(clock)
    # Historical bulk imports reuse one timestamp across minutes of play.
    bulk = {stamp for stamp, clocks in clock_spans.items() if max(clocks) - min(clocks) > slack}
    candidates = [(i, clock, stamp) for i, (clock, _, _, stamp) in enumerate(rows)
                  if stamp is not None and stamp not in bulk and start <= stamp <= end
                  and start + length - clock - slack <= stamp <= end - clock + slack]

    def follows(a, b):
        return 0 <= b[2] - a[2] and a[1] - b[1] <= b[2] - a[2] + slack

    # Longest plausible chain, in both directions. In a tie, emit only anchors
    # present in every best chain, rather than guessing which edit was late.
    before, after = [], [1] * len(candidates)
    for i, row in enumerate(candidates):
        before.append(1 + max((before[j] for j in range(i) if follows(candidates[j], row)), default=0))
    for i in reversed(range(len(candidates))):
        after[i] += max((after[j] for j in range(i + 1, len(candidates))
                         if follows(candidates[i], candidates[j])), default=0)
    best = max(before, default=0)
    choices = Counter(a for a, b in zip(before, after) if a + b - 1 == best)
    keep = {row[0] for row, a, b in zip(candidates, before, after) if a + b - 1 == best and choices[a] == 1}
    for i, row in enumerate(rows):
        if i not in keep:
            row[3] = None


def enrich(game, payload):
    header = payload.get('header', {})
    if str(header.get('id')) != game['id']:
        raise ValueError('ESPN summary belongs to a different game')
    match, = header.get('competitions', [])
    teams = {team['homeAway']: team for team in match['competitors']}
    home, away = teams['home'], teams['away']
    if str(home.get('team', {}).get('id')) != '2116' or match['status']['type']['name'] not in FINALS:
        raise ValueError('ESPN summary does not confirm a final UCF home game')
    result = dict(game)
    if attendance := score_attendance((payload.get('gameInfo') or {}).get('attendance')):
        result.setdefault('attendance', attendance)
    totals = [score(team.get('score')) for team in (home, away)]
    if None in totals or totals[0] == totals[1] or result.get('finalScore', totals) != totals:
        return result
    final_score(result, totals)
    parsed = [[score(line) for line in team.get('linescores', [])] for team in (home, away)]
    if any(None in side for side in parsed):
        return result
    points = [[p for p in side if p is not None] for side in parsed]
    regulation = 2 if game['sport'] == 'mens-basketball' else 4
    count = len(points[0])
    if (count < regulation or count != len(points[1]) or list(map(sum, points)) != totals
            or any(sum(points[0][:n]) != sum(points[1][:n]) for n in range(regulation, count))):
        return result
    plays = payload.get('plays') or []
    timing, ends = observed_timing(game, plays, regulation, count)
    result.update(timing)
    periods = [list(pair) for pair in zip(*points)]
    linescore = {'away': away.get('team', {}).get('abbreviation') or 'OPP', 'periods': periods, 'ends': ends}
    scoring = scoring_timeline(game, plays, regulation, periods, timing, ends)
    if any(scoring):
        linescore['scoring'] = scoring
    result['linescore'] = linescore
    return result


def fetch(url):
    request = Request(url, headers={'User-Agent': 'citronaut.space/1.0'})
    for attempt in range(2):
        try:
            with urlopen(request, timeout=12) as response:
                return json.load(response) if url.startswith(ESPN_ROOT) else response.read().decode('utf-8')
        except OSError as error:
            if attempt or (isinstance(error, HTTPError) and error.code < 500 and error.code != 429):
                raise
            sleep(0.5)


def espn_url(sport, path):
    return f'{ESPN_ROOT}{sport.replace("-basketball", "-college-basketball")}/{path}'


def season_games(sport, year, get):
    label = f'{year - 1}-{year % 100:02}'  # ESPN's key is the spring/ending year for both sports.
    path = f'teams/2116/schedule?season={year}'
    feeds = [get(espn_url(sport, path + suffix)) for suffix in ('', '&seasontype=3')]
    events = {}
    for i, feed in enumerate(feeds):
        candidates = feed['events']
        if feed.get('team', {}).get('id') != '2116' or not isinstance(candidates, list):
            raise ValueError('ESPN did not return the UCF schedule')
        if i == 1 and not candidates:
            continue  # No NCAA/NIT/WNIT/other results for this season.
        requested = feed.get('requestedSeason', {})
        if requested.get('year') != year or requested.get('displayName') != label or not candidates:
            raise ValueError(f'ESPN did not return the requested {label} schedule')
        for event in candidates:
            events[str(event['id'])] = event
    official = official_events(get(UCF_SCHEDULE.format(sport=sport, label=label)))
    excluded = set()
    games = schedule_games(sport, events.values(), official, excluded=excluded)
    return games, excluded


def validate_archive(years):
    # Verified native IDs do not overlap in the fetched men's/women's archive.
    # Never let an upstream collision silently overwrite a game in the shared store.
    seen = set()
    for year, games in years.items():
        if not year.isascii() or not year.isdecimal() or str(int(year)) != year:
            raise ValueError(f'invalid season key: {year}')
        for game in games:
            event_id = game['id']
            if not isinstance(event_id, str) or not event_id.isascii() or not event_id.isdecimal():
                raise ValueError('invalid ESPN event ID')
            if event_id in seen:
                raise ValueError(f'duplicate ESPN event ID: {event_id}')
            if game.get('sport') not in SPORTS:
                raise ValueError(f'unknown basketball sport for ESPN event {event_id}')
            seen.add(event_id)


def seed_archive(output, seed, db):
    db.parent.mkdir(parents=True, exist_ok=True)
    bundle = read_legacy(seed)
    validate_archive(bundle)
    finals = {game['id']: game for games in bundle.values() for game in games if game['completed']}
    with transaction(db) as conn:
        years = load_seasons(conn)
        if not years:
            years = read_legacy(output) or bundle
        validate_archive(years)
        # The bundled seed enriches existing volumes, but never rolls back their
        # newer schedule, times, finals, period totals, or existing timelines.
        for games in years.values():
            for game in games:
                if game['completed'] and (record := finals.get(game['id'])) and score_basis(game) == score_basis(record):
                    if scoring := record.get('linescore', {}).get('scoring'):
                        game['linescore'].setdefault('scoring', scoring)
        save_seasons(conn, years)
    if years:
        publish(db, output, str(ORLANDO), compact_games=True)
    return {event_id: score_basis(game) for event_id, game in finals.items()}


def active_seasons(today):
    if today.month >= 10:
        return [today.year + 1]
    return [today.year] if today.month <= 4 else []


def merge_final(old, game):
    if not old.get('completed'):
        return game
    if not game['completed'] or (old.get('finalScore') and not game.get('finalScore')):
        return old
    if (old['day'], old['scheduled'], old.get('finalScore')) != (game['day'], game['scheduled'], game.get('finalScore')):
        return game

    old_lines, new_lines = old.get('linescore'), game.get('linescore')
    if old_lines and new_lines:
        if old_lines['periods'] != new_lines['periods']:
            return game  # Corrected period totals invalidate the old timeline too.
        timing_keys = ('kickoff', 'halftime', 'final')
        blank = [None] * len(old_lines['periods'])
        lost_timing = (any(k in old and k not in game for k in timing_keys)
                       or any(a is not None and b is None for a, b in zip(old_lines['ends'], new_lines['ends'])))
        lost_scoring = any(a and (not b or sum(row[3] is not None for row in a) > sum(row[3] is not None for row in b))
                           for a, b in zip(old_lines.get('scoring', blank), new_lines.get('scoring', blank)))
        if lost_timing or lost_scoring:
            # Keep the observed details together; mixing timelines can break their anchors.
            game = {k: v for k, v in game.items() if k not in (*timing_keys, 'linescore')}
    return dict(old, **game)


def score_basis(game):
    return (game['sport'], game['day'], game['scheduled'], game.get('finalScore'),
            game.get('linescore', {}).get('periods'))


def backfill_scores(output, db, seasons=None, *, get=fetch, known=None):
    """Read saved finals and fetch only their summaries; never refresh schedules."""
    with transaction(db) as conn:
        years = load_seasons(conn)
    if not years:
        raise RuntimeError('No stored basketball schedules to backfill')
    errors = []
    checked = {}
    candidates = [(year, game) for year, games in years.items() if seasons is None or int(year) in seasons
                  for game in games if game['completed'] and not game.get('linescore', {}).get('scoring')
                  and (known is None or known.get(game['id']) != score_basis(game))]
    if not candidates:
        return errors
    with ThreadPoolExecutor(max_workers=8) as pool:
        pending = [(year, game, pool.submit(get, espn_url(game['sport'], f'summary?event={game["id"]}')))
                   for year, game in candidates]
        for year, game, future in pending:
            try:
                enriched = enrich({k: v for k, v in game.items() if k != 'linescore'}, future.result())
            except UPSTREAM_ERRORS as error:
                errors.append(f'{year} {game["sport"]} {game["id"]}: {error}')
                continue
            checked[game['id']] = (score_basis(game), enriched)

    if checked:
        accepted = {}
        with transaction(db) as conn:
            years = load_seasons(conn)
            for games in years.values():
                for game in games:
                    event_id = game['id']
                    if event_id not in checked or not game['completed']:
                        continue
                    basis, enriched = checked[event_id]
                    old = game.get('linescore', {})
                    new = enriched.get('linescore', {})
                    if score_basis(game) != basis or old.get('scoring'):
                        continue  # Another refresh changed this record during the fetch.
                    if not old and new:
                        for key in ('finalScore', 'result', 'linescore', 'kickoff', 'halftime', 'final', 'attendance'):
                            if key in enriched:
                                game.setdefault(key, enriched[key])
                    elif new.get('scoring') and new['periods'] == old.get('periods'):
                        old['scoring'] = new['scoring']
                    accepted[event_id] = score_basis(game)
            save_seasons(conn, years)
        if known is not None:
            known.update(accepted)
    publish(db, output, str(ORLANDO), compact_games=True)
    return errors


def sync(output, db, seasons, *, full=False, get=fetch):
    errors = []
    with transaction(db) as conn, ThreadPoolExecutor(max_workers=8) as pool:
        years = load_seasons(conn)
        schedules = [(year, sport, pool.submit(season_games, sport, year, get))
                     for year in seasons for sport in SPORTS]
        details, refreshed = [], []
        for year, sport, future in schedules:
            try:
                games, excluded = future.result()
            except UPSTREAM_ERRORS as error:
                errors.append(f'{year} {sport}: {error}')
                continue
            key = str(year)
            old = {game['id']: game for game in years.get(key, []) if game['sport'] == sport}
            kept = {}
            for game in games:
                event_id = game['id']
                kept[event_id] = merge_final(old.get(event_id, {}), game)
                if game['completed'] and (full or not game.get('finalScore') or not kept[event_id].get('linescore')):
                    # Fetch against the incoming schedule, not the fallback: a
                    # scoreless schedule may have a genuinely corrected summary.
                    details.append((year, sport, game, kept,
                                    pool.submit(get, espn_url(sport, f'summary?event={event_id}'))))
            # Preserve finals absent from a partial listing or lacking fresh
            # venue evidence, but not those explicitly canceled or relocated.
            kept.update((event_id, game) for event_id, game in old.items()
                        if event_id not in kept and event_id not in excluded and game['completed'])
            refreshed.append((key, sport, kept))
        for year, sport, game, kept, future in details:
            event_id = game['id']
            try:
                enriched = enrich(game, future.result())
            except UPSTREAM_ERRORS as error:
                errors.append(f'{year} {sport} {event_id}: {error}')
                continue
            kept[event_id] = merge_final(kept[event_id], enriched)
        for key, sport, kept in refreshed:
            other = [game for game in years.get(key, []) if game['sport'] != sport]
            years[key] = other + list(kept.values())
        if not years:
            raise RuntimeError('No basketball schedules retrieved. ' + '; '.join(errors))
        validate_archive(years)
        for games in years.values():
            games.sort(key=lambda game: (game['day'], game['scheduled'] or 0, game['sport'], game['id']))
        save_seasons(conn, years)
    publish(db, output, str(ORLANDO), compact_games=True)
    return errors


def report_errors(errors):
    for error in errors:
        print(error, file=sys.stderr)


def watch(output, seed, db, *, get_summary=fetch):
    known = seed_archive(output, seed, db)
    while True:
        seasons = active_seasons(datetime.now(ORLANDO).date())
        if seasons:
            try:
                report_errors(sync(output, db, seasons))
            except ARCHIVE_ERRORS as error:
                report_errors([f'Basketball sync failed: {error}; retrying in 24 hours.'])
            try:
                # Only enrich the active season. Completed seasons are local
                # history, even when their feeds never supplied play-by-play.
                report_errors(backfill_scores(output, db, seasons, get=get_summary, known=known))
            except ARCHIVE_ERRORS as error:
                report_errors([f'Basketball score backfill failed: {error}; retrying in 24 hours.'])
        sleep(DAY)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--first', type=int, default=FIRST_SEASON, help='first season ending year for full refresh or backfill')
    parser.add_argument('--last', type=int, help='last season ending year for full refresh or backfill')
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--full', action='store_true', help='refresh all requested seasons, including old summaries')
    modes.add_argument('--backfill-scores', action='store_true', help='fill missing timelines from saved final game summaries only')
    modes.add_argument('--seed-only', action='store_true', help='initialize or re-export SQLite without contacting sources')
    modes.add_argument('--watch', action='store_true', help='seed, then refresh the active October–April season daily')
    parser.add_argument('--db', type=Path, help='persistent SQLite archive')
    parser.add_argument('--seed', type=Path, default=DEFAULT_SEED, help='bundled JSON seed')
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT, help='generated browser JSON')
    args = parser.parse_args()
    today = datetime.now(ORLANDO).date()
    current = active_seasons(today)
    last = args.last if args.last is not None else (current[0] if current else today.year)
    if not FIRST_SEASON <= args.first <= last:
        parser.error(f'expected {FIRST_SEASON} <= --first <= --last')
    db = args.db or (DEFAULT_DATABASE if args.output.resolve() == DEFAULT_OUTPUT else args.output.with_suffix('.sqlite'))
    if db.resolve() in {args.output.resolve(), args.seed.resolve()}:
        parser.error('--db must be different from the JSON seed and output')
    try:
        if args.watch:
            watch(args.output, args.seed, db)
            return 0
        seed_archive(args.output, args.seed, db)
        if args.seed_only or not (current or args.full or args.backfill_scores):
            if not args.output.is_file():
                raise ValueError('no bundled, published or stored basketball archive')
            return 0
        if args.backfill_scores:
            errors = backfill_scores(args.output, db, range(args.first, last + 1))
        else:
            errors = sync(args.output, db, range(args.first, last + 1) if args.full else current, full=args.full)
        report_errors(errors)
        return int(bool(errors))
    except ARCHIVE_ERRORS as error:
        report_errors([f'Basketball sync failed: {error}'])
        return 1


if __name__ == '__main__':
    sys.exit(main())
