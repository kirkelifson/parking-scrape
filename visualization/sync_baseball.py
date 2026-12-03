#!/usr/bin/env python3
"""Rebuild the John Euliano Park baseball archive from UCF Athletics and ESPN."""
from __future__ import annotations

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, replace
from datetime import date, datetime, time, timezone
from html import unescape
import json
from pathlib import Path
import re
from shutil import which
import subprocess
import sys
from tempfile import NamedTemporaryFile
from urllib.parse import urljoin
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

UCF = 'https://ucfknights.com'
SCHEDULE = UCF + '/sports/baseball/schedule/season/{year}'
ESPN = 'https://site.api.espn.com/apis/site/v2/sports/baseball/college-baseball'
ORLANDO = ZoneInfo('America/New_York')
FIRST_YEAR = 2017
OUTPUT = Path(__file__).with_name('baseball-games.json')

# The migrated schedule repeats the opening time (or adds one minute) for
# these 2021 nightcaps. UCF's recaps establish their order, not an exact time.
# https://ucfknights.com/news/2021/04/16/ucf-takes-two-in-war-on-i-4-doubleheader
# https://ucfknights.com/news/2021/04/17/knights-clinch-war-on-i4-series
# https://ucfknights.com/news/2021/04/30/knights-bounce-back-to-pick-up-game-two-win-in-doubleheader
# https://ucfknights.com/news/2021/05/07/baseball-splits-twin-bill-with-wichita-state
# https://ucfknights.com/news/2021/05/20/pitching-dominates-as-ucf-sweeps-doubleheader
RELATIVE_NIGHTCAPS = {'985', '987', '993', '997', '1005', '1128'}


@dataclass(frozen=True)
class ScheduledGame:
    native_id: str
    day: date
    scheduled: int | None
    opponent: str
    score: list
    result: str
    box: str


def schedule_rows(html, year):
    if not re.search(rf'<title>Baseball {year}\b', html):
        raise ValueError(f'wrong UCF schedule for {year}')
    graph = json.loads(capture(r'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', html))['@graph']
    events = [event for event in graph if event.get('@type') == 'Event']
    cards = re.split(r'data-testid="schedule-event-item"\s+data-event-id="([0-9]+)"', html)[1:]
    if not events or len(cards) != 2 * len(events):
        raise ValueError(f'{year}: schedule card and event counts disagree')
    rows = []
    for event, native_id, card in zip(events, cards[::2], cards[1::2]):
        location = text(capture(r'class="schedule-event-location">(.*?)</span>', card))
        city_only = year <= 2023 and location.casefold().rstrip('.') in {'orlando, fla', 'orlando, fl'}
        if not (park_candidate(location, year) or city_only) or not event['name'].startswith('UCF vs. '):
            continue
        if event.get('eventStatus') in {'EventCancelled', 'EventPostponed', 'EventMovedOnline'}:
            continue
        label = capture(r'<div class="schedule-event-item-result__label">(.*?)</div>', card)
        final = re.search(r'(Win|Loss|Tie)\s+([0-9]+)\s*[-–]\s*([0-9]+)', text(label))
        if not final:
            continue
        opponent = text(capture(r'data-testid="schedule-event-opponent">(.*?)</strong>', card))
        if not opponent or event['name'] != f'UCF vs. {opponent}':
            raise ValueError(f'{year}/{native_id}: card and event opponents disagree: {opponent!r}, {event["name"]!r}')
        schedule = event['eventSchedule']
        day = date.fromisoformat(schedule['startDate'])
        if day.year != year or schedule.get('scheduleTimezone') != 'America/New_York':
            raise ValueError(f'{year}/{native_id}: unexpected scheduled date or zone')
        clock = schedule.get('startTime')
        scheduled = wall_stamp(day, clock) if clock and clock != '00:00:00' else None
        score = [int(final[2]), int(final[3])]
        result = final[1].lower()
        if outcome(score) != result:
            raise ValueError(f'{year}/{native_id}: score {score} contradicts {result}')
        box = urljoin(UCF, capture(r'<a href="([^"]+)" class="schedule-event-box-score-link', card))
        if box != f'{UCF}/boxscore/{native_id}':
            raise ValueError(f'{year}/{native_id}: missing official box score')
        rows.append(ScheduledGame(native_id, day, scheduled, opponent, score, result, box))
    return rows


def outcome(score):
    return 'win' if score[0] > score[1] else 'loss' if score[0] < score[1] else 'tie'


def official_box(html, game):
    # UCF's official box page carries its event identity, schedule, result,
    # neutral flag and links as references into the Nuxt SSR data array.
    data = json.loads(capture(r'<script[^>]+id="__NUXT_DATA__"[^>]*>(.*?)</script>', html))
    stores = data[data[data[1]['data']][1]]
    page = data[stores[f'schedule-event-post-event-page-{game.native_id}']]
    event = data[page['event']]
    get = lambda key: data[event[key]]
    if str(get('id')) != game.native_id:
        raise ValueError(f'{game.box}: wrong event')
    if get('neutral_event') or get('venue_type') != 'home' or get('is_exhibition'):
        return None
    result = data[event['schedule_event_result']]
    score = [int(float(data[result[key]])) for key in ('winning_score', 'losing_score')]
    if data[result['result']] == 'loss':
        score.reverse()
    if score != game.score or data[result['result']] != game.result:
        raise ValueError(f'{game.box}: official finals disagree')
    stamp = datetime.fromisoformat(get('datetime').replace('Z', '+00:00')).astimezone(ORLANDO)
    if stamp.date() != game.day:
        raise ValueError(f'{game.box}: schedule and official box dates disagree')
    wmt = get('wmt_stats2_iframe_url')
    if not isinstance(wmt, str) or not re.fullmatch(r'https://wmt\.games/ucfknights/stats/match/full/[0-9]+', wmt):
        raise ValueError(f'{game.box}: missing official scoring iframe')
    pdfs = [url for ix in get('schedule_event_links') or [] for link in [data[ix]]
            for url in [data[link['link']]] if isinstance(url, str)
            and re.fullmatch(r'https://storage\.googleapis\.com/ucfknights-com-prod/[^\s]+\.pdf', url)
            and data[link['title']] in {'Box', 'Box (PDF)', 'Box Score (PDF)'}]
    return wmt, pdfs[0] if pdfs else None, not get('tba') and not get('is_all_day')


def team_key(value):
    value = re.sub(r'^#\s*\d+(?:/\d+)?\s*', '', value)
    aliases = {'southfla': 'southflorida', 'usf': 'southflorida', 'wichitast': 'wichitastate',
               'miamifl': 'miami'}
    key = re.sub(r'[^a-z0-9]', '', value.casefold())
    return aliases.get(key, key)


def espn_event(espn, game):
    matches = set()
    for event in espn:
        for match in event.get('competitions', []):
            status = match.get('status', {}).get('type', {})
            if not status.get('completed') or not status.get('name', '').startswith('STATUS_FINAL') or match.get('neutralSite'):
                continue
            teams = {team['homeAway']: team for team in match['competitors']}
            if str(teams.get('home', {}).get('id')) != '160' or 'away' not in teams:
                continue
            away = teams['away']['team']
            if team_key(game.opponent) not in {team_key(away.get(key, '')) for key in
                                                 ('location', 'displayName', 'shortDisplayName', 'abbreviation')}:
                continue
            stamp = datetime.fromisoformat(match['date'].replace('Z', '+00:00')).astimezone(ORLANDO)
            if stamp.date() != game.day:
                continue
            scores = [teams[side].get('score') for side in ('home', 'away')]
            scores = [value.get('value') if isinstance(value, dict) else value for value in scores]
            if [str(s) for s in game.score] != [str(s).removesuffix('.0') for s in scores]:
                continue
            venue = match.get('venue', {}).get('fullName', '')
            if venue and not park_candidate(venue, game.day.year):
                continue
            native_id = str(event['id'])
            if re.fullmatch(r'[0-9]+', native_id):
                matches.add(native_id)
    return next(iter(matches)) if len(matches) == 1 else None


def text(html):
    return ' '.join(unescape(re.sub(r'<!--.*?-->|<[^>]*>', '', html, flags=re.S)).split())


def capture(pattern, html):
    match = re.search(pattern, html, re.S)
    return match[1] if match else ''


def park_candidate(location, year):
    name = location.casefold().strip()
    if 'john euliano park' in name.split(' / ') or 'ucf baseball complex' in name.split(' / '):
        return True
    # These migrated schedules show only the city. The official season
    # announcements and venue history identify the home park; the importer
    # also requires each individual box to identify UCF as the home team.
    return 2017 <= year <= 2019 and name.rstrip('.') in {'orlando, fla', 'orlando, fl'}


def wall_stamp(day, clock='00:00:00'):
    return int(datetime.combine(day, time.fromisoformat(clock), timezone.utc).timestamp())


def wmt_periods(html, day, score):
    heading = text(capture(r'<h2[^>]+match-scoreboard__heading[^>]*>(.*?)</h2>', html))
    if not heading.endswith(f' at UCF, {day:%m/%d/%Y}'):
        return None
    return wmt_scorecard(html, score)


def wmt_scorecard(html, score):
    table = capture(r'<table\b[^>]*>(.*?)</table>', html)
    rows = [[text(value) for value in re.findall(r'<t[dh]\b[^>]*>(.*?)</t[dh]>', row, re.S)]
            for row in re.findall(r'<tr\b[^>]*>(.*?)</tr>', table, re.S)]
    if len(rows) != 3 or not all(len(row) == len(rows[0]) for row in rows):
        return None
    header, away, home = rows
    if (header[-3:] != ['R', 'H', 'E'] or home[0] != 'UCF' or
            [home[-3], away[-3]] != list(map(str, score))):
        return None
    innings = header[1:-3]
    if [re.sub(r'(st|nd|rd|th)$', '', value) for value in innings] != list(map(str, range(1, len(innings) + 1))):
        return None
    return reconcile_periods(home[1:-3], away[1:-3], score)


def reconcile_periods(home, away, score):
    """Return UCF-first inning runs, preserving an explicit unplayed bottom."""
    if not home or len(home) != len(away):
        return None
    periods = []
    for i, pair in enumerate(zip(home, away)):
        runs = []
        for side, value in enumerate(pair):
            if re.fullmatch(r'[0-9]+', value):
                runs.append(int(value))
            elif (value.upper() == 'X' and i == len(home) - 1 and side == 0
                  and score[0] > score[1]):
                runs.append(None)
            else:
                return None
        periods.append(runs)
    return periods if [sum(v or 0 for v in side) for side in zip(*periods)] == score else None


def pdf_details(content, day, score):
    """Read a dated scoring table and the explicit local first pitch, if present."""
    header = '\n'.join(content.splitlines()[:12])
    month = day.strftime('%b')
    if not re.search(rf'\b(?:0?{day.month}/0?{day.day}/{day.year}|'
                     rf'{month}\.?\s+0?{day.day},\s+{day.year})\b', header, re.I):
        return None, None
    box = re.search(r'^[ \t]*(?:Score by Innings|Team)[ \t]+((?:\d+[ \t]+)+)R[ \t]+H[ \t]+E'
                    r'([ \t]+LOB)?[^\n]*\n([^\n]+)\n([^\n]+)', content, re.I | re.M)
    if not box:
        return None, None
    innings = len(box[1].split())
    stats = 4 if box[2] else 3
    away, home = box[3].split(), box[4].split()
    if len(home) <= innings + stats or len(away) <= innings + stats:
        return None, None
    if home[:-innings - stats] != ['UCF'] or [home[-stats], away[-stats]] != list(map(str, score)):
        return None, None
    periods = reconcile_periods(home[-innings - stats:-stats], away[-innings - stats:-stats], score)
    if periods is None:
        return None, None
    stamps = set()
    starts = re.findall(r'\bStart:[ \t]*([^\n]+?)[ \t]+Time:', content, re.I)
    starts += re.findall(r'\bFirst Pitch:?\s*([^\n]+?)[ \t]+Duration\b', content, re.I)
    for value in starts:
        clock = re.fullmatch(r'(\d{1,2})(?::([0-5]\d))?\s*([ap])\.?m\.?', value, re.I)
        if value.lower() == 'noon':
            stamps.add(wall_stamp(day, '12:00:00'))
        elif clock and 1 <= int(clock[1]) <= 12:
            hour = int(clock[1]) % 12 + (12 if clock[3].lower() == 'p' else 0)
            stamps.add(wall_stamp(day, f'{hour:02d}:{clock[2] or "00"}:00'))
    return periods, next(iter(stamps)) if len(stamps) == 1 else None


def fetch(url, path, offline) -> bytes:
    if path.is_file():
        return path.read_bytes()
    if offline:
        raise FileNotFoundError(f'not cached: {url} ({path.name})')
    for _ in range(2):
        try:
            return download(url, path)
        except OSError:
            pass
    return download(url, path)


def download(url, path) -> bytes:
    if url.startswith(ESPN + '/'):
        # ESPN's public endpoint returns 403 to urllib from some hosts.
        data = subprocess.run(['curl', '--fail', '--silent', '--show-error', '--location',
                               '--max-time', '35', url], capture_output=True, check=True).stdout
    else:
        with urlopen(Request(url, headers={'User-Agent': 'citronaut.space/1.0'}), timeout=35) as response:
            data = response.read()
    path.write_bytes(data)
    return data


def import_game(game, espn, cache, offline):
    metadata = official_box(fetch(game.box, cache / f'box-{game.native_id}.html', offline).decode(), game)
    if metadata is None:
        return None
    wmt_url, pdf_url, time_known = metadata
    known_suspension = game.native_id == '1127'
    # UCF's migrated schedule files the first Wichita State game under the
    # restart date. Its own recap and the official box date record one out on
    # May 18, with the opener completed on May 19. The recap gives no exact
    # finish time for the opener; 11:37 p.m. was the end of the nightcap.
    # https://ucfknights.com/news/2023/05/19/baseball-splits-doubleheader-with-wichita-state
    if known_suspension:
        game = replace(game, day=date(2023, 5, 18), scheduled=wall_stamp(date(2023, 5, 18), '18:00:00'))
    if game.native_id in RELATIVE_NIGHTCAPS:
        game = replace(game, scheduled=None)
    wmt_id = wmt_url.rsplit('/', 1)[1]
    wmt = fetch(wmt_url, cache / f'wmt-{wmt_id}.html', offline).decode()
    venue = text(capture(r'Venue</dt><dd[^>]*>(.*?)</dd>', wmt))
    if venue and not park_candidate(venue, game.day.year):
        return None
    if not venue and game.day.year >= 2020:
        raise ValueError(f'{wmt_url}: missing corroborating venue')
    heading = text(capture(r'<h2[^>]+match-scoreboard__heading[^>]*>(.*?)</h2>', wmt))
    if not heading.endswith(f' at UCF, {game.day:%m/%d/%Y}'):
        raise ValueError(f'{wmt_url}: unexpected date or home team: {heading}')
    innings = wmt_periods(wmt, game.day, game.score)
    kickoff = None
    if pdf_url:
        pdf_data = fetch(pdf_url, cache / f'{game.native_id}.pdf', offline)
        document = subprocess.run(['pdftotext', '-layout', '-', '-'], input=pdf_data, capture_output=True, check=True)
        pdf_innings, kickoff = pdf_details(document.stdout.decode(), game.day, game.score)
        if pdf_innings:
            if innings and innings != pdf_innings:
                print(f'{game.box}: official innings disagree; using official PDF {pdf_url}', file=sys.stderr)
            innings = pdf_innings
    if not innings:
        print(f'{game.box}: no reconciled inning scores', file=sys.stderr)
    native_id = espn_event(espn, game)
    opponent = re.sub(r'^#\s*\d+(?:/\d+)?\s*', '', game.opponent)
    row = {'id': native_id or f'ucf-baseball-{game.native_id}', 'sport': 'mens-baseball',
           'day': wall_stamp(game.day), 'opponent': opponent, 'result': game.result,
           'score': game.score, 'source': game.box}
    if known_suspension:
        row['completionDay'] = wall_stamp(date(2023, 5, 19))
    if time_known and game.scheduled is not None:
        row['scheduled'] = game.scheduled
    if known_suspension and kickoff is None:
        kickoff = wall_stamp(game.day, '18:00:00')
    if game.native_id == '1128':
        # Minute-level game-end time explicitly reported in the recap.
        kickoff = kickoff or wall_stamp(game.day, '20:00:00')
        row['final'] = wall_stamp(game.day, '23:37:00')
    if kickoff is not None:
        row['kickoff'] = kickoff
    if innings:
        row['linescore'] = {'periods': innings}
    return row


def verify_home_totals(html, year, rows):
    record = capture(r'<[^>]+schedule-stats-item__label[^>]*>Home</[^>]+>\s*'
                     r'<[^>]+schedule-stats-item__value[^>]*>([^<]+)', html)
    totals = Counter(row['result'] for row in rows)
    actual = [totals[label] for label in ('win', 'loss', 'tie')]
    if record.count('-') == 1 and not actual[2]:
        actual.pop()
    if '-'.join(map(str, actual)) != record:
        raise ValueError(f'{year}: park finals total {actual} but UCF lists home record {record!r}')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
                                     epilog='Requires Poppler pdftotext and curl (for live ESPN requests).')
    parser.add_argument('--from-year', type=int, help='first season to import (defaults to the latest completed season)')
    parser.add_argument('--through-year', type=int, help='last season to import (defaults to --from-year)')
    parser.add_argument('--output', type=Path, default=OUTPUT)
    parser.add_argument('--cache-dir', type=Path, required=True, help='raw source cache; use a fresh directory to refresh')
    parser.add_argument('--offline', action='store_true', help='rebuild from an already downloaded source cache')
    args = parser.parse_args(argv)
    today = datetime.now(ORLANDO).date()
    latest = today.year - (today.month < 7)
    first = args.from_year if args.from_year is not None else (args.through_year or latest)
    last = args.through_year if args.through_year is not None else first
    if not FIRST_YEAR <= first <= last <= latest:
        parser.error(f'choose a completed season range within {FIRST_YEAR}–{latest}')
    if not which('pdftotext'):
        parser.error('pdftotext (Poppler) is required')
    if not args.offline and not which('curl'):
        parser.error('curl is required to fetch ESPN schedule data')
    args.cache_dir.mkdir(parents=True, exist_ok=True)
    seasons = json.loads(args.output.read_text(encoding='utf-8'))['seasons'] if args.output.exists() else {}
    seen = {game['id'] for key, games in seasons.items() if not first <= int(key) <= last for game in games}
    for year in range(first, last + 1):
        html = fetch(SCHEDULE.format(year=year), args.cache_dir / f'{year}.html', args.offline).decode()
        url = f'{ESPN}/teams/160/schedule?season={year}'
        espn = json.loads(fetch(url, args.cache_dir / f'espn-team-{year}.json', args.offline))
        if espn.get('requestedSeason', {}).get('year') != year:
            raise ValueError(f'{year}: ESPN returned the wrong requested season')
        candidates = schedule_rows(html, year)
        if len({g.native_id for g in candidates}) != len(candidates):
            raise ValueError(f'{year}: duplicate UCF event IDs')
        with ThreadPoolExecutor(max_workers=10) as pool:
            games = [row for row in pool.map(lambda g: import_game(g, espn['events'], args.cache_dir, args.offline),
                                             candidates) if row is not None]
        verify_home_totals(html, year, games)
        old_sources = {game['source'] for game in seasons.get(str(year), [])}
        if old_sources - {game['source'] for game in games}:
            raise ValueError(f'{year}: import would remove previously archived games')
        for row in games:
            if row['id'] in seen:
                raise ValueError(f'{year}: duplicate archive game ID {row["id"]}')
            seen.add(row['id'])
        games.sort(key=lambda g: (g['day'], g.get('kickoff', g.get('scheduled', g['day'] + 86400))))
        seasons[str(year)] = games
        print(f'{year}: {len(games)} finals, {sum("linescore" in g for g in games)} inning lines, '
              f'{sum(g["id"].isdecimal() for g in games)} ESPN IDs, {sum("kickoff" in g for g in games)} first pitches')
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile('w', dir=args.output.parent, delete=False, encoding='utf-8') as tmp:
        json.dump({'seasons': dict(sorted(seasons.items()))}, tmp, ensure_ascii=False, separators=(',', ':'))
        tmp.write('\n')
    Path(tmp.name).chmod(0o644)
    Path(tmp.name).replace(args.output)
    print(f'{len(seen)} games written to {args.output}')


if __name__ == '__main__':
    main()
