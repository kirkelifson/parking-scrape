'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const {DAY, SLOT, lowerBound, locate, advance, coverage, flows, firstReading, hasStarted, campusAt, campusActivity, downtownSwitchTime,
    dayWindow, dayFrame, leadInFrame, daylight, frameProgress, parseDate} = ParkingReplay;
  const stamp = seconds => new Date(seconds * 1000).toISOString();
  const dateStr = seconds => stamp(seconds).slice(0, 10);
  const displayDate = new Intl.DateTimeFormat('en-US', {weekday:'short', month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit', timeZone:'UTC'});
  const kickoffTime = new Intl.DateTimeFormat('en-US', {hour:'numeric', minute:'2-digit', timeZone:'UTC'});
  const gameModes = {pregame:'Pregame', play:'On field', halftime:'Halftime', postgame:'Postgame'};
  const sports = {football:['Football','college-football','FB'],
    'mens-basketball':['Men’s basketball','mens-college-basketball','MBB'],
    'womens-basketball':['Women’s basketball','womens-college-basketball','WBB'],
    'mens-baseball':['Men’s baseball','college-baseball','BSB']};
  const sportGroups = {football:['football'],basketball:['mens-basketball','womens-basketball'],baseball:['mens-baseball']};
  const gameSport = game => game.sport ?? 'football';
  const gameTime = game => game.kickoff ?? game.scheduled;
  const {isBasketball} = ParkingStadium;
  const {isBaseball} = ParkingBaseball;
  const gameModel = game => isBaseball(game) ? ParkingBaseball : ParkingStadium;
  const gameWindow = game => gameModel(game).gameWindow(game);
  const recordedFinish = game => gameModel(game).recordedFinish(game);
  const venue = game => isBaseball(game) ? 'baseball' : isBasketball(game) ? 'arena' : 'stadium';
  const startLabel = game => isBaseball(game) ? 'First pitch' : isBasketball(game) ? 'Tipoff' : 'Kickoff';
  const campusInfo = {
    main: ['01', 'Main campus', 'https://map.ucf.edu/'],
    downtown: ['02', 'Downtown', 'https://www.ucf.edu/downtown/transportation/']
  };
  const nums = new Intl.NumberFormat('en-US');
  const range = $('scrub');
  const dayRange = $('day-scrub');
  const badge = $('daylight');
  const date = $('date');
  const dateGo = $('date-go');
  const status = $('status-line');
  const monthsCache = new Map();
  const rows = new Map();
  const gamesByDay = new Map(), jumps = new Map();
  const observedDays = new Set();
  let games = [], footballGames = [], basketballGames = [], baseballGames = [], greekWins = [], football, basketball, baseball;
  let selectedBaseball = null;
  let gameNotice = '', gameVenue = null, shownGame = null;
  let arenaWalk = null;
  let scene, manifest, campus, selected = null, selectedLot = null, frames, month, frame;
  let day;
  let samples = {}, phase = 0, playing = false, pending = false, requestId = 0;
  let startDay, dayCount, downtownStart, archiveCoverage, lastTick = 0, noteUntil = 0, note = '';
  const campusIndices = {};

  function time() { return frames?.[frame]?.[0]; }
  function ready() { return time() !== undefined; }
  function updateScene(rebuildTraffic = false, walkElapsed = 0, resetWalk = rebuildTraffic) {
    const recorded = ready() ? time() + phase * SLOT : undefined;
    const history = rebuildTraffic ? recentTraffic() : undefined;
    football = ParkingStadium.gameAt(footballGames, recorded);
    if (arenaWalk && !(recorded >= arenaWalk.start && recorded < arenaWalk.end)) arenaWalk = null;
    basketball = ParkingStadium.gameAt(arenaWalk ? [arenaWalk.game] : basketballGames, recorded);
    if (selectedBaseball) {
      const timing = gameWindow(selectedBaseball);
      if (recorded < (timing?.arrival ?? selectedBaseball.day) || recorded >= (timing?.clear ?? selectedBaseball.day + DAY)) selectedBaseball = null;
    }
    baseball = ParkingBaseball.gameAt(selectedBaseball ? [selectedBaseball] : baseballGames, recorded);
    const display = recorded === undefined ? undefined : gameForDisplay(recorded);
    // Send the card's score to the focused board without attaching an inactive game to the animation.
    const ballpark = !baseball.game && gameVenue === 'baseball' && scene?.watchingBallpark() &&
      display?.score && isBaseball(display.game) ? {...baseball, score:display.score} : baseball;
    const expressway = scene?.update(samples, recorded, history, football, manifest?.firstSeen, greekWins, basketball, walkElapsed, resetWalk, ballpark);
    $('highway-note').hidden = !expressway?.status || recorded === undefined;
    $('focus-incident').hidden = !expressway?.event;
    if (expressway && $('highway-detail').textContent !== expressway.status) $('highway-detail').textContent = expressway.status;
    const greek = scene?.greekStatus();
    const walking = greek?.walkers.some(p=>p.opacity>.1);
    $('greek-note').hidden = !greek?.party && !walking;
    $('focus-walk').hidden = !walking;
    const greekText = greek?.party ? 'Victory party · Greek Park' : 'Fan walk · Tailgate to Greek Park';
    if ($('greek-detail').textContent !== greekText) $('greek-detail').textContent = greekText;
    if (recorded === undefined) return;
    refreshGame(display);
    const {period} = daylight(recorded);
    if (badge.textContent !== period) {
      badge.dataset.period = period;
      badge.textContent = period;
      badge.hidden = false;
    }
  }
  function gameForDisplay(recorded) {
    if (campus !== 'main') return {};
    const today = gamesByDay.get(Math.floor(recorded / DAY) * DAY) ?? [];
    const local = gameVenue ? today.filter(game => venue(game) === gameVenue) : [];
    const states = {stadium:football,arena:basketball,baseball};
    const preferred = states[gameVenue ?? 'stadium'];
    const other = Object.values(states).find(state=>state!==preferred && state.game);
    if (preferred.game) return preferred;
    if (selectedBaseball && gameVenue === 'baseball') return {game:selectedBaseball,score:ParkingBaseball.scoreAt(selectedBaseball,recorded)};
    if (other && !local.length) return other;
    const options = local.length ? local : today;
    const distance = game => Math.abs((gameTime(game) ?? game.day) - recorded);
    const game = options.reduce((nearest, candidate) => !nearest || distance(candidate) < distance(nearest) ? candidate : nearest, null);
    return {game, score:gameModel(game).scoreAt(game, recorded)};
  }
  function fanWindow(game, direction) {
    const timing = isBasketball(game) && ParkingStadium.gameWindow(game);
    if (!timing) return null;
    const [start, end] = direction === 'arrivals' ? [timing.arrival, timing.kickoff] : [timing.end, timing.clear];
    const target = start + .33 * (end - start), day = Math.floor(target / DAY) * DAY;
    return observedDays.has(day) ? {start, end, target, day} : null;
  }
  function refreshGame({game, mode:phase, score}) {
    const key = game ? `${gameSport(game)}:${game.id}:${phase}:${score?.label}:${score?.completed}:${score?.total}:${score?.estimated}` : '';
    if (key === gameNotice) return;
    gameNotice = key;
    shownGame = game;
    $('game-note').hidden = !game;
    if (!game) return;
    const time = gameTime(game), sport = gameSport(game), start = startLabel(game);
    const timing = time == null ? `${start} TBD` : `${game.kickoff ? start : `Scheduled ${start.toLowerCase()}`} ${kickoffTime.format(time * 1000)} ET`;
    const mode = phase === 'play' && isBasketball(game) ? 'On court' : gameModes[phase];
    const estimated = mode === 'Halftime' && !game.halftime || mode === 'Postgame' && !recordedFinish(game);
    const result = (mode === 'Postgame' || score?.label === 'FINAL') && game.result && (game.result === 'tie' ? 'Tie' : `UCF ${game.result}`);
    $('game-detail').textContent = [sports[sport][0], `UCF vs ${game.opponent}`, timing, mode && `${mode}${estimated ? ' (est.)' : ''}`, result].filter(Boolean).join(' · ');
    $('game-source').href = game.source ?? `https://www.espn.com/${sports[sport][1]}/game/_/gameId/${encodeURIComponent(game.id)}`;
    $('focus-scoreboard').textContent = isBasketball(game) ? 'View arena' : 'View scoreboard';
    $('arena-arrivals').hidden = !fanWindow(game, 'arrivals');
    $('arena-exits').hidden = !fanWindow(game, 'exits');
    const table=$('game-score');
    table.hidden=!score;
    const totals=$('game-totals'), showTotals=isBaseball(game) && Boolean(score?.total);
    totals.hidden=!showTotals;
    if (showTotals) {
      for (const [i, team] of ['UCF',score.away].entries()) {
        const line=totals.children[i];
        line.firstElementChild.textContent=team;
        line.lastElementChild.textContent=score.total[i];
      }
    }
    if(!score) return;
    const caption=document.createElement('caption');
    caption.textContent=`${score.label}${score.periodOnly ? isBaseball(game) ? ' · inning totals only' : ' · period totals only' : ''}${score.estimated?' · timing estimated':''}`;
    const head=document.createElement('thead'), headings=head.insertRow();
    for(const label of ['Team',...score.periods.map((_,i)=>gameModel(game).periodLabel(i,game)),'Total']) {
      const th=document.createElement('th'); th.scope='col'; th.textContent=label; headings.append(th);
    }
    const body=document.createElement('tbody');
    for(const [i,team] of ['UCF',score.away].entries()) {
      const row=body.insertRow(), th=document.createElement('th');
      th.scope='row'; th.textContent=team; row.append(th);
      for(const points of score.periods) row.insertCell().textContent=points?.[i]??(isBaseball(game) && i===0 && points ? '×' : '—');
      row.insertCell().textContent=score.total?.[i]??'—';
    }
    table.replaceChildren(caption,head,body);
  }

  function loadGames(footballSchedule, basketballSchedule, baseballSchedule) {
    const list = schedule => Object.values(schedule?.seasons ?? {}).flat();
    footballGames = list(footballSchedule);
    basketballGames = list(basketballSchedule).filter(isBasketball);
    baseballGames = list(baseballSchedule).filter(isBaseball);
    games = [...footballGames, ...basketballGames, ...baseballGames].sort((a,b) => b.day - a.day || (gameTime(b) ?? 0) - (gameTime(a) ?? 0));
    greekWins = ParkingGreekWalk.winEvents(footballGames, ParkingStadium.recordedFinish);
    for (const [t] of manifest.campusDays?.main ?? manifest.days) observedDays.add(t);
    for (const game of games) {
      if (!gamesByDay.has(game.day)) gamesByDay.set(game.day, []);
      gamesByDay.get(game.day).push(game);
      if (!observedDays.has(game.day)) continue;
      const sport = gameSport(game), key = `${sport}:${game.id}`;
      jumps.set(key, game);
    }
    const filter=$('game-sport'), available=new Set([...jumps.values()].map(gameSport));
    for (const option of filter.options) option.disabled=!sportGroups[option.value].some(sport=>available.has(sport));
    if (filter.selectedOptions[0]?.disabled) filter.value=[...filter.options].find(option=>!option.disabled)?.value ?? '';
    filter.closest('.game-picker').hidden=!jumps.size;
    refreshGamePicker();
    if (archiveCoverage) drawArchiveGames(archiveCoverage);
    if (day) drawDayGames(day.start);
    updateScene();
  }

  function refreshGamePicker() {
    const picker=$('games'), group=$('game-sport').value, included=sportGroups[group] ?? [];
    const seasons=new Map();
    for (const [key,game] of jumps) {
      const sport=gameSport(game);
      if(!included.includes(sport)) continue;
      const date=dateStr(game.day), year=date.slice(0,4);
      if(!seasons.has(year)) {
        const section=document.createElement('optgroup'); section.label=year; seasons.set(year,section);
      }
      const time=gameTime(game), timing=time==null ? 'time TBD' : `${kickoffTime.format(time*1000)} ET`;
      const team=group==='basketball' ? `${sports[sport][2]} · ` : '';
      seasons.get(year).append(new Option(`${date} · ${team}${game.opponent} · ${timing}`,key));
    }
    picker.replaceChildren(new Option('Choose a home game',''),...seasons.values());
    picker.disabled=!seasons.size;
  }

  function gameRailMark(className, title, left, right) {
    const mark = document.createElement('span');
    mark.className = className;
    mark.title = title;
    mark.style.left = `${left*100}%`;
    if (right !== undefined) mark.style.width = `${(right-left)*100}%`;
    return mark;
  }

  function drawArchiveGames(values) {
    const markers = campus === 'main' ? ParkingStadium.archiveGameMarkers(games, startDay, dayCount, values) : [];
    $('archive-game-rail').replaceChildren(...markers.map(({game,position,observed})=>{
      const kickoff = gameTime(game);
      const timing = kickoff == null ? `${startLabel(game)} TBD` : `${kickoffTime.format(kickoff*1000)} ET`;
      const title = `${dateStr(game.day)} · ${sports[gameSport(game)][0]} · UCF vs ${game.opponent} · ${timing}${observed ? '' : ' · No parking readings'}`;
      return gameRailMark(`game-pin ${gameSport(game)}${observed ? '' : ' no-readings'}`, title, position);
    }));
    const legend = $('game-legend'), marked = new Set(markers.map(({game}) => gameSport(game)));
    legend.replaceChildren(...Object.entries(sports).filter(([sport]) => marked.has(sport)).map(([sport, [label,,abbr]]) => {
      const item = document.createElement('span');
      item.className = sport; item.title = label; item.textContent = abbr;
      return item;
    }));
    legend.hidden = !markers.length;
  }

  function drawDayGames(start) {
    const rail = $('day-game-rail'), caption = $('day-game-caption');
    const bands = campus === 'main' ? ParkingStadium.dayGameBands(games,start,{gameWindow,recordedFinish}) : [];
    const marks = [], labels = [];
    for (const band of bands) {
      const sport = gameSport(band.game), startName = startLabel(band.game);
      const title = `${sports[sport][0]} · UCF vs ${band.game.opponent}`;
      const format = t => kickoffTime.format(t*1000);
      if (band.left === null) {
        const pitch = gameTime(band.game);
        if (band.game.completionDay > band.game.day && Number.isFinite(pitch)) {
          const label = `${title} · ${band.game.kickoff == null ? `Scheduled ${startName.toLowerCase()}` : startName} ${format(pitch)} ET · Suspended`;
          marks.push(gameRailMark(`game-kickoff ${sport}`, label, (pitch-start)/DAY));
          labels.push(label);
        } else labels.push(`${title} · ${startName} TBD`);
        continue;
      }
      const endLabel = `${format(band.end)}${band.end >= start+DAY ? ' next day' : ''} ET`;
      const timing = band.kickoff === null ? `Continues until ${endLabel}` : `${format(band.start)}–${endLabel}`;
      const label = `${title} · ${timing}${band.estimated ? ' (est. finish)' : ''}`;
      marks.push(gameRailMark(`game-band ${sport}${band.estimated?' estimated':''}`,label,band.left,band.right));
      if (band.kickoff !== null) marks.push(gameRailMark(`game-kickoff ${sport}`,
        `${title} · ${band.game.kickoff == null ? 'Scheduled ' + startName.toLowerCase() : startName} ${format(band.start)} ET`,band.kickoff));
      labels.push(label);
    }
    rail.replaceChildren(...marks);
    caption.textContent = labels.join(' / ');
    caption.title = caption.textContent;
    caption.hidden = !labels.length;
  }

  function recentTraffic() {
    if (!ready()) return [];
    const history = [];
    // Include delayed departures on the longest alternate routes when seeking.
    const lookback = campus === 'main' ? ParkingTraffic.MAIN_TRAFFIC_HISTORY_SLOTS : 28;
    for (let i = frame - 1; i >= 0 && i >= frame - lookback; i--) {
      const [t, ...items] = frames[i];
      if (frames[i + 1][0] - t !== SLOT) break;
      history.push([t, Object.fromEntries(manifest.garages.map((id, k) => [id, items[k]]))]);
    }
    return history.reverse();
  }
  function statusMessage(text, cut = false) {
    status.textContent = text;
    status.classList.toggle('cut', cut);
  }
  function noteJump(seconds, prefix = 'GAP SKIPPED') {
    const mins = Math.ceil(seconds / 60);
    const days = Math.floor(mins / 1440);
    const hours = Math.floor(mins % 1440 / 60);
    const rest = mins % 60;
    const result = [days && `${days}d`, hours && `${hours}h`, rest && `${rest}m`].filter(Boolean).join(' ');
    note = `${prefix} · ${result || '<1m'}`;
    noteUntil = performance.now() + 4600;
    statusMessage(note, true);
  }
  function canStep(direction) {
    return ready() && (direction > 0 ? (frame < frames.length - 1 || month < manifest.months.length - 1) : (frame > 0 || month > 0));
  }
  function refreshControls() {
    $('play').disabled = !ready();
    $('play').textContent = playing ? 'Ⅱ' : '▶';
    $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
    $('prev').disabled = !canStep(-1);
    $('next').disabled = !canStep(1);
    range.disabled = !manifest;
    date.disabled = dateGo.disabled = startDay === undefined;
    dayRange.disabled = !ready();
  }
  function setPlaying(next) {
    playing = next && ready();
    lastTick = 0;
    refreshControls();
  }

  async function readJSON(url) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.json();
  }
  function getMonth(i) {
    if (!monthsCache.has(i)) {
      const promise = readJSON(`data/${manifest.months[i].id}.json`).then(items => {
        if (!items.length) throw new Error('Empty month in archive');
        return items;
      }).catch(error => { monthsCache.delete(i); throw error; });
      monthsCache.set(i, promise);
      if (monthsCache.size > 8) monthsCache.delete(monthsCache.keys().next().value);
    }
    return monthsCache.get(i);
  }
  function selectFrame(i, data, j, nextPhase = 0, preferredCampus = campus, automatic = false, walkElapsed = 0) {
    const previous = time();
    month = i; frames = data; frame = j; phase = nextPhase;
    const [t, ...items] = frames[frame];
    samples = Object.fromEntries(manifest.garages.map((id, k) => [id, items[k]]));
    const clock = $('clock');
    clock.textContent = displayDate.format(t * 1000);
    clock.dateTime = stamp(t).slice(0, 16);
    const ymd = dateStr(t);
    range.value = (Math.floor(t / DAY) * DAY - startDay) / DAY;
    range.setAttribute('aria-valuetext', ymd);
    const nextCampus = campusAt(preferredCampus, t, downtownStart);
    if (campus !== nextCampus) showCampus(nextCampus);
    else {
      refreshDay(t);
      refreshReadings();
      const discontinuous = previous !== t - SLOT;
      updateScene(discontinuous, automatic && !discontinuous ? walkElapsed : 0, discontinuous || !automatic);
    }
    refreshControls();
    if (j > frames.length - 4 && canStep(1) && i + 1 < manifest.months.length) getMonth(i + 1).catch(() => {});
  }
  function showDateError(message) {
    $('date-error').textContent = message;
    if (message) date.setAttribute('aria-invalid', 'true');
    else date.removeAttribute('aria-invalid');
  }
  function jumpToDate(event) {
    event.preventDefault();
    if (startDay === undefined) return;
    const t = parseDate(date.value);
    const endDay = startDay + (dayCount - 1) * DAY;
    const message = t === null ? 'Enter a valid date (YYYY-MM-DD).' :
      t < startDay || t > endDay ? `Choose ${dateStr(startDay)} through ${dateStr(endDay)}.` : '';
    showDateError(message);
    if (message) { date.focus(); return; }
    void seek(t, true);
  }
  function refreshDay(t) {
    if (!day || t < day.start || t >= day.start + DAY) {
      day = dayWindow(frames, t);
      const canvas = $('day-coverage');
      const indices = selected ? [manifest.garages.indexOf(selected)] : campusIndices[campus];
      const activity = campusActivity(frames, day, indices);
      canvas.width = activity.length;
      const context = canvas.getContext('2d');
      const style = getComputedStyle(canvas);
      const colors = Array.from({length:5}, (_, i) => style.getPropertyValue(`--coverage-${i}`).trim());
      let count = 0;
      activity.forEach((level, slot) => {
        if (!level) return;
        context.fillStyle = colors[level];
        context.fillRect(slot, 0, 1, 1);
        count++;
      });
      $('day-count').textContent = `${count} / ${activity.length} readings`;
      drawDayGames(day.start);
    }
    dayRange.value = Math.floor((t - day.start) / SLOT);
    dayRange.setAttribute('aria-valuetext', `${stamp(t).slice(11, 16)} on ${dateStr(t)}`);
  }
  function selectDayFrame(index, requested = frames[index][0]) {
    lastTick = 0;
    arenaWalk = null;
    ++requestId; pending = false;
    noteUntil = 0;
    const actual = frames[index][0];
    if (actual !== requested) {
      noteUntil = performance.now() + 4600;
      statusMessage(`NO READING AT ${stamp(requested).slice(11, 16)} · SHOWING ${stamp(actual).slice(11, 16)}`, true);
    }
    selectFrame(month, frames, index);
    $('load-message').hidden = true;
  }
  function showError(error) {
    console.error(error);
    setPlaying(false);
    const message = $('load-message');
    message.textContent = !manifest ? 'Archive unavailable. Run the SQLite export and serve the visualization folder over HTTP.' : 'Could not load this part of the archive. Try another date or reload.';
    message.hidden = false;
  }
  async function seek(t, explain = false, game = null, preferredCampus = campus, walk = null) {
    if (!manifest || !Number.isFinite(t)) return;
    const token = ++requestId;
    pending = true;
    try {
      const lookup = locate(manifest.months, walk?.day ?? game?.day ?? t);
      const data = await getMonth(lookup.month);
      if (token !== requestId) return;
      let j = Math.min(data.length - 1, lowerBound(data, game ? t : lookup.time));
      let startPhase = 0, target = t, missedLeadIn = false;
      let missing = game ? `NO ${startLabel(game).toUpperCase()} READING` : '';
      if (walk) {
        const first = lowerBound(data, Math.max(walk.day, walk.start));
        const end = lowerBound(data, Math.min(walk.day + DAY, walk.end));
        if (first === end) {
          noteUntil = performance.now() + 4600;
          statusMessage('NO PARKING READINGS DURING THIS WALK', true);
          return;
        }
        j = Math.max(first, Math.min(end - 1, j));
      } else if (game) {
        const times = gameWindow(game);
        const gameDay = dayWindow(data, game.day);
        const {first, end} = gameDay;
        if (first === end) return;
        if (times && venue(game) === 'stadium') {
          target = times.arrival - SLOT;
          const leadIn = leadInFrame(data, times.arrival, gameDay);
          j = leadIn?.index ?? first;
          startPhase = leadIn?.phase ?? 0;
          missedLeadIn = !leadIn;
          missing = missedLeadIn ? 'NO PRE-ARRIVAL READING' : 'GAP BEFORE ARRIVALS';
        } else {
          // Use the preceding reading when its slot covers tipoff or first pitch.
          if (times?.kickoff === t && j > first && data[j][0] > t && t - data[j-1][0] < SLOT) {
            j--;
            startPhase = (t-data[j][0]) / SLOT;
          }
          if (times && (j >= end || data[j][0] > times.end)) {
            const before = j - 1;
            if (before >= first && data[before][0] >= times.arrival && data[before][0] < times.end) j = before;
          }
          j = Math.max(first, Math.min(end - 1, j));
        }
      }
      const diff = data[j][0] + startPhase * SLOT - target;
      noteUntil = 0;
      if (game && !walk && gameTime(game) != null && (missedLeadIn || Math.abs(diff) >= SLOT)) {
        noteUntil = performance.now() + 4600;
        statusMessage(`${missing} · SHOWING ${stamp(data[j][0]).slice(11, 16)}`, true);
      } else if (explain && diff >= SLOT) noteJump(diff, 'NEXT READING');
      if (game) gameVenue = venue(game);
      selectedBaseball = isBaseball(game) ? game : null;
      arenaWalk = walk ? {...walk, game} : null;
      selectFrame(lookup.month, data, j, startPhase, game ? 'main' : preferredCampus);
      if (game) {
        focusGarage(null);
        scene?.focus(gameVenue);
      }
      $('load-message').hidden = true;
      lastTick = 0;
    } catch (error) {
      if (token === requestId) showError(error);
    } finally { if (token === requestId) pending = false; }
  }

  async function step(direction, automatic = false, carry = 0, walkElapsed = 0) {
    if (!ready() || (pending && automatic)) return;
    const token = ++requestId;
    if (!canStep(direction)) { pending = false; setPlaying(false); return; }
    const origin = time();
    pending = true;
    try {
      let i = month, j = frame + direction, data = frames;
      if (j < 0 || j >= frames.length) {
        i += direction;
        data = await getMonth(i);
        if (token !== requestId) return;
        j = direction > 0 ? 0 : data.length - 1;
      }
      const jump = advance(origin, data[j][0]);
      if (jump.skipped) noteJump(jump.skipped);
      const last = j === data.length - 1 && i === manifest.months.length - 1;
      selectFrame(i, data, j, jump.skipped || last ? 0 : carry, campus, automatic, walkElapsed);
      $('load-message').hidden = true;
    } catch (error) {
      if (token === requestId) showError(error);
    } finally { if (token === requestId) pending = false; }
  }

  function GarageName(id) { return id.length === 1 ? `Garage ${id}` : `${id} Garage`; }
  function refreshCampusAvailability() {
    const tab = document.querySelector('[data-campus=downtown]');
    tab.disabled = !Number.isFinite(downtownStart);
    tab.title = tab.disabled ? 'No Downtown readings in this archive' : '';
  }
  let campusJumpRequest;
  function switchCampus(key) {
    if (key==='downtown') {
      const target=downtownSwitchTime(time(),downtownStart);
      if(target===null) return;
      if(target!==time()) {
        void seek(target,false,null,key);
        campusJumpRequest = requestId;
        return;
      }
    }
    // Supersede a campus jump, not playback stepping across a month boundary.
    if (pending && campusJumpRequest === requestId) { ++requestId; pending = false; }
    showCampus(key);
  }
  function refreshReadings() {
    const reports = Object.keys(window.UCFCampus[campus].garages).map(id => samples[id]);
    const movement = flows(reports);
    $('reporting').textContent = `${reports.filter(Boolean).length} / ${reports.length} reporting`;
    $('in').textContent = movement ? nums.format(movement[0]) : '—';
    $('out').textContent = movement ? nums.format(movement[1]) : '—';
    for (const [id, row] of rows) {
      const sample = samples[id];
      const unrecorded = ready() && !hasStarted(manifest?.firstSeen, id, time());
      const occupancy = ParkingDecks.occupancyStatus(sample);
      row.button.setAttribute('aria-pressed', String(id === selected));
      row.button.classList.toggle('missing', !sample);
      row.button.dataset.unrecorded = String(unrecorded);
      row.button.dataset.occupancy = occupancy ?? '';
      if (occupancy) row.button.setAttribute('aria-description', occupancy === 'empty' ? 'Empty' : 'Full');
      else row.button.removeAttribute('aria-description');
      row.number.textContent = sample ? `${nums.format(sample[0])} / ${nums.format(sample[1])}` : unrecorded ? 'Not yet recorded' : 'No reading';
      row.bar.style.width = sample ? `${100 * sample[0] / sample[1]}%` : '0';
    }
    const entry = window.UCFCampus[campus].garages[selected];
    const sample = samples[selected];
    $('references').hidden = !entry;
    if (!entry) {
      $('detail-info').textContent = selectedLot ? `${selectedLot} · Surface parking` :
        'Select a garage to zoom in and open its map and photo references.';
      return;
    }
    const title = GarageName(selected);
    const first = manifest?.firstSeen?.[selected];
    const missing = hasStarted(manifest?.firstSeen, selected, time()) ? 'Not reporting at this time' :
      Number.isFinite(first) ? `First reading: ${displayDate.format(first * 1000)}` : 'No readings in this archive';
    $('detail-info').textContent = `${title} · ${!sample ? missing : sample[2] == null ? 'Occupancy only · no comparable earlier reading' : `${nums.format(sample[2])} in / ${nums.format(sample[3])} out (inferred)`}`;
    const search = encodeURIComponent(`UCF ${title} Orlando`);
    $('google-map').href = entry.map || `https://www.google.com/maps/search/?api=1&query=${search}`;
    $('google-images').href = entry.images || `https://www.google.com/search?tbm=isch&q=${search}`;
    $('garage-source').href = entry.reference || campusInfo[campus][2];
  }
  function saveView() {
    const hash = new URLSearchParams({campus});
    if (selected) hash.set('garage', selected);
    history.replaceState(null, '', `#${hash}`);
  }
  function focusGarage(id) {
    selectedLot = null;
    const previous = selected;
    selected = Object.hasOwn(window.UCFCampus[campus].garages, id) ? id : null;
    if (selected) gameVenue = null;
    scene?.focus(selected);
    if (selected !== previous) refreshTimelines();
    refreshReadings();
    saveView();
  }
  function showCampus(key) {
    const data = window.UCFCampus[key];
    if (!data || campusAt(key, time(), downtownStart) !== key) return;
    campus = key;
    selected = null;
    selectedLot = null;
    for (const button of document.querySelectorAll('[data-campus]')) button.setAttribute('aria-pressed', String(button.dataset.campus === key));
    const [index, title, source] = campusInfo[key];
    $('campus-index').textContent = `CAMPUS ${index} / 02`;
    $('campus-title').textContent = title;
    $('focus-mall').hidden = key !== 'main';
    $('focus-union').hidden = key !== 'main';
    $('focus-boardwalk').hidden = key !== 'main';
    $('focus-hec').hidden = key !== 'main';
    $('focus-arena').hidden = key !== 'main';
    $('focus-baseball').hidden = key !== 'main';
    $('focus-greek').hidden = key !== 'main';
    $('focus-lots').hidden = key !== 'main';
    $('focus-highway').hidden = key !== 'downtown';
    $('focus-eola').hidden = key !== 'downtown';
    $('campus-source').href = source;
    rows.clear(); $('garages').replaceChildren();
    for (const id of Object.keys(data.garages)) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'garage'; button.dataset.garage = id;
      button.innerHTML = '<span class="garage-name"></span><span class="garage-number"></span><span class="garage-meter" aria-hidden="true"><span></span></span>';
      button.querySelector('.garage-name').textContent = GarageName(id);
      button.addEventListener('click', () => focusGarage(id));
      rows.set(id, {button, number: button.querySelector('.garage-number'), bar: button.querySelector('.garage-meter span')});
      $('garages').append(button);
    }
    scene?.setCampus(data);
    refreshTimelines();
    updateScene(true);
    refreshReadings();
    saveView();
  }

  function refreshTimelines() {
    const campusTitle = campusInfo[campus][1];
    const title = selected ? GarageName(selected) : campusTitle;
    $('day-title').textContent = `${title.toUpperCase()} · 24H ACTIVITY`;
    day = null;
    if (ready()) refreshDay(time());

    const garageDays = selected ? manifest?.garageDays?.[selected] : undefined;
    const archiveTitle = $('archive-title');
    archiveTitle.textContent = `${(garageDays ? title : campusTitle).toUpperCase()} · ARCHIVE COVERAGE`;
    archiveTitle.title = selected && !garageDays ? 'Re-export the archive to show coverage for individual garages.' : '';
    if (!manifest) return;
    archiveCoverage = coverage(garageDays ?? manifest.campusDays?.[campus] ?? manifest.days, startDay, dayCount);
    drawCalendar(archiveCoverage);
    drawArchiveGames(archiveCoverage);
  }

  function drawCalendar(values) {
    const canvas = $('coverage');
    const w = canvas.width = Math.max(1, Math.floor(canvas.clientWidth));
    canvas.height = 12;
    const context = canvas.getContext('2d');
    const style = getComputedStyle(canvas);
    const colors = Array.from({length:5}, (_, i) => style.getPropertyValue(`--coverage-${i}`).trim());
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let i = Math.floor(x * dayCount / w), end = Math.ceil((x + 1) * dayCount / w); i < end; i++) count = Math.max(count, values[i] ?? 0);
      context.fillStyle = colors[Math.ceil(count / 24)];
      context.fillRect(x, 0, 1, 12);
    }
    const ticks = $('ticks');
    ticks.replaceChildren();
    const firstYear = Number(dateStr(startDay).slice(0, 4));
    const lastYear = Number(dateStr(startDay + (dayCount - 1) * DAY).slice(0, 4));
    const stride = Math.max(1, Math.ceil((lastYear - firstYear + 1) * 55 / w));
    for (let y = firstYear; y <= lastYear; y += stride) {
      const x = 100 * (Date.UTC(y, 0, 1) / 1000 - startDay) / (DAY * Math.max(1, dayCount - 1));
      if (x < 3 || x > 97) continue;
      const el = document.createElement('span');
      el.textContent = y; el.style.left = `${x}%`;
      ticks.append(el);
    }
  }

  function tick(now) {
    const previousPhase = phase, previousTime = time();
    let walkElapsed = 0;
    if (playing && lastTick && !pending) {
      if (!canStep(1)) setPlaying(false);
      else {
        const watchingBasketball = campus==='main' && gameVenue==='arena' && basketball?.mode==='play';
        const watchingBaseball = campus==='main' && scene?.watchingBallpark() && baseball?.mode==='play';
        const scorePace = watchingBasketball && basketball.game.linescore?.scoring ? 8 : watchingBaseball ? 6 : 1;
        const clock = previousTime+phase*SLOT;
        const crashPace = campus==='downtown' && scene ? ParkingHighway.incidentPace(clock) : 1;
        const elapsed = now - lastTick;
        walkElapsed = Math.min(250, elapsed) / 1000;
        const progress = frameProgress(phase, elapsed, Number($('speed').value) / (scorePace * crashPace));
        if (progress.advance) {
          phase = .999;
          void step(1, true, progress.phase, walkElapsed);
          walkElapsed = 0;
        } else phase = progress.phase;
      }
    }
    lastTick = now;
    if (now >= noteUntil && ready()) {
      const label = canStep(1) ? '15 MIN / FRAME · OUTAGES AUTO-SKIPPED' : 'END OF ARCHIVE';
      if (status.textContent !== label) statusMessage(label);
    }
    if (phase !== previousPhase && time() === previousTime) updateScene(false, walkElapsed);
    scene?.animateIncident(now);
    requestAnimationFrame(tick);
  }
  async function init() {
    const hash = new URLSearchParams(location.hash.slice(1));
    try {
      scene = window.createParkingScene({canvas: $('map'), labels: $('labels'), onGarage: focusGarage});
      if (matchMedia('(pointer: coarse)').matches) $('map-hint').textContent = 'Drag to orbit · Pinch to zoom · Two fingers to pan';
      else if (scene.trackpad) $('map-hint').textContent = 'Two fingers to pan · Pinch to zoom · Drag or Option-scroll to orbit';
    } catch (error) {
      console.error(error);
      $('map-hint').textContent = '3D view unavailable in this browser. Archive controls remain usable.';
      document.querySelector('.camera').hidden = true;
    }
    showCampus('main');
    refreshControls();
    for (const button of document.querySelectorAll('[data-campus]')) button.addEventListener('click', () => switchCampus(button.dataset.campus));
    $('rotate-left').addEventListener('click', () => scene?.rotate(-1));
    $('rotate-right').addEventListener('click', () => scene?.rotate(1));
    $('zoom-in').addEventListener('click', () => scene?.zoomBy(1.28));
    $('zoom-out').addEventListener('click', () => scene?.zoomBy(1 / 1.28));
    $('focus-mall').addEventListener('click', () => { focusGarage(null); scene?.focus('mall'); });
    $('focus-union').addEventListener('click', event => {
      event.currentTarget.blur(); focusGarage(null); gameVenue = null; scene?.focus('union'); updateScene();
    });
    $('focus-boardwalk').addEventListener('click', event => {
      event.currentTarget.blur(); focusGarage(null); gameVenue = null; scene?.focus('boardwalk'); updateScene();
    });
    $('focus-hec').addEventListener('click', event => {
      event.currentTarget.blur(); focusGarage(null); gameVenue = null; scene?.focus('hec'); updateScene();
    });
    $('focus-arena').addEventListener('click', event => {
      event.currentTarget.blur(); focusGarage(null); gameVenue = 'arena'; scene?.focus('arena'); updateScene();
    });
    $('focus-baseball').addEventListener('click', event => {
      event.currentTarget.blur(); focusGarage(null); gameVenue = 'baseball'; scene?.focus('baseball'); updateScene();
    });
    $('focus-scoreboard').addEventListener('click', event => {
      if (!shownGame) return;
      event.currentTarget.blur(); focusGarage(null); gameVenue = venue(shownGame);
      scene?.focus(gameVenue === 'baseball' ? 'baseball-scoreboard' : gameVenue === 'stadium' ? 'scoreboard' : gameVenue);
      updateScene();
    });
    for (const direction of ['arrivals','exits']) $('arena-' + direction).addEventListener('click', event => {
      const walk = fanWindow(shownGame, direction);
      if (!walk) return;
      event.currentTarget.blur();
      void seek(walk.target, false, shownGame, 'main', walk);
    });
    $('focus-greek').addEventListener('click', () => { focusGarage(null); scene?.focus('greek'); });
    $('focus-walk').addEventListener('click', () => { focusGarage(null); scene?.focus('greek-walk'); });
    $('focus-lots').addEventListener('click', event => {
      event.currentTarget.blur();
      focusGarage(null);
      const lot=scene?.nextLot();
      if(lot) {
        selectedLot = lot.includes(' ') ? 'South stadium lot' : `Lot ${lot}`;
        refreshReadings();
      }
    });
    $('focus-highway').addEventListener('click', () => { focusGarage(null); scene?.focus('highway'); });
    $('focus-eola').addEventListener('click', event => { event.currentTarget.blur(); focusGarage(null); scene?.focus('eola'); });
    $('focus-incident').addEventListener('click', event => { event.currentTarget.blur(); focusGarage(null); scene?.focus('highway-incident'); });
    $('reset').addEventListener('click', () => { gameVenue = null; focusGarage(null); scene?.reset(); updateScene(); });
    $('play').addEventListener('click', () => setPlaying(!playing));
    $('prev').addEventListener('click', () => { setPlaying(false); void step(-1); });
    $('next').addEventListener('click', () => { setPlaying(false); void step(1); });
    $('game-sport').addEventListener('change',refreshGamePicker);
    $('games').addEventListener('change', event => {
      const game = jumps.get(event.target.value);
      event.target.value = '';
      if (!game) return;
      void seek(gameTime(game) ?? game.day, false, game);
    });
    $('date-jump').addEventListener('submit', jumpToDate);
    date.addEventListener('input', () => showDateError(''));
    range.addEventListener('input', () => { void seek(startDay + Number(range.value) * DAY, true); });
    dayRange.addEventListener('input', () => {
      if (!day) return;
      const slot = Number(dayRange.value);
      selectDayFrame(dayFrame(frames, day, slot), day.start + slot * SLOT);
    });
    dayRange.addEventListener('keydown', event => {
      if (!day) return;
      // Walk observed frames, so repeated arrows can cross even a long gap.
      const delta = {ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1}[event.key];
      if (!delta) return;
      event.preventDefault();
      selectDayFrame(Math.max(day.first, Math.min(day.end - 1, frame + delta)));
    });
    addEventListener('keydown', event => {
      if (event.code === 'Space' && !event.repeat && !event.target.closest?.('button,input,select,a,summary')) {
        event.preventDefault(); setPlaying(!playing);
      }
    });
    window.__app = {
      state: () => ({campus, selected, time: time(), month, frame, phase, playing, pending, samples, speed: Number($('speed').value), status: status.textContent}),
      debug: () => ({scene: scene?.debug(), manifest, football, basketball, baseball})
    };
    document.addEventListener('visibilitychange', () => { lastTick = 0; });
    requestAnimationFrame(tick);
    try {
      const schedules = Promise.all(['football','basketball','baseball'].map(sport =>
        readJSON(`data/${sport}-games.json`).catch(() => readJSON(`${sport}-games.json`)).catch(() => null)));
      manifest = await readJSON('data/index.json');
      for (const [key, data] of Object.entries(window.UCFCampus)) {
        campusIndices[key] = manifest.garages.flatMap((id, i) => Object.hasOwn(data.garages, id) ? [i] : []);
      }
      downtownStart = firstReading(manifest.firstSeen, Object.keys(window.UCFCampus.downtown.garages));
      refreshCampusAvailability();
      const first = manifest.months[0].first, last = manifest.months.at(-1).last;
      $('archive-range').textContent = `${dateStr(first)} → ${dateStr(last)}`;
      startDay = Math.floor(first / DAY) * DAY;
      dayCount = Math.floor(last / DAY) - Math.floor(first / DAY) + 1;
      range.max = dayCount - 1;
      refreshTimelines();
      const observer = new ResizeObserver(() => drawCalendar(archiveCoverage));
      observer.observe($('coverage'));
      loadGames(...await schedules);
      const initial=manifest.recommended ?? first, downtown=hash.get('campus')==='downtown';
      await seek(downtown ? downtownSwitchTime(initial,downtownStart) ?? initial : initial, false, null, downtown ? 'downtown' : 'main');
      if (hash.get('garage')) focusGarage(hash.get('garage'));
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(true);
    } catch (error) { showError(error); }
  }
  init().catch(showError);
})();
