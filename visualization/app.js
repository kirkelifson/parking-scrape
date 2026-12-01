'use strict';

(() => {
  const $ = id => document.getElementById(id);
  const {DAY, SLOT, lowerBound, locate, advance, coverage, flows, firstReading, hasStarted, campusAt, campusActivity,
    dayWindow, dayFrame, daylight, frameProgress, parseDate} = ParkingReplay;
  const stamp = seconds => new Date(seconds * 1000).toISOString();
  const dateStr = seconds => stamp(seconds).slice(0, 10);
  const displayDate = new Intl.DateTimeFormat('en-US', {weekday:'short', month:'short', day:'numeric', year:'numeric', hour:'numeric', minute:'2-digit', timeZone:'UTC'});
  const shortDate = new Intl.DateTimeFormat('en-US', {month:'short', day:'numeric', year:'numeric', timeZone:'UTC'});
  const kickoffTime = new Intl.DateTimeFormat('en-US', {hour:'numeric', minute:'2-digit', timeZone:'UTC'});
  const gameModes = {pregame:'Pregame', play:'On field', halftime:'Halftime', postgame:'Postgame'};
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
  let games = [], greekWins = [], football, gameNotice = '';
  let scene, manifest, campus, selected = null, selectedLot = null, frames, month, frame;
  let day;
  let samples = {}, phase = 0, playing = false, pending = false, requestId = 0;
  let startDay, dayCount, downtownStart, archiveCoverage, lastTick = 0, noteUntil = 0, note = '';
  const campusIndices = {};

  function time() { return frames?.[frame]?.[0]; }
  function ready() { return time() !== undefined; }
  function updateScene(rebuildTraffic = false) {
    const recorded = ready() ? time() + phase * SLOT : undefined;
    const history = rebuildTraffic ? recentTraffic() : undefined;
    football = ParkingStadium.gameAt(games, recorded);
    const expressway = scene?.update(samples, recorded, history, football, manifest?.firstSeen, greekWins);
    $('highway-note').hidden = !expressway || recorded === undefined;
    $('focus-incident').hidden = !expressway?.event;
    if (expressway && $('highway-detail').textContent !== expressway.status) $('highway-detail').textContent = expressway.status;
    const greek = scene?.greekStatus();
    const walking = greek?.walkers.some(p=>p.opacity>.1);
    $('greek-note').hidden = !greek?.party && !walking;
    $('focus-walk').hidden = !walking;
    const greekText = greek?.party ? 'Simulated victory party · Greek Park' : 'Simulated fan walk · Tailgate to Greek Park';
    if ($('greek-detail').textContent !== greekText) $('greek-detail').textContent = greekText;
    if (recorded === undefined) return;
    refreshGame(recorded);
    const {period} = daylight(recorded);
    if (badge.textContent !== period) {
      badge.dataset.period = period;
      badge.textContent = period;
      badge.hidden = false;
    }
  }
  function refreshGame(recorded) {
    const game = campus === 'main' ? football.game ?? gamesByDay.get(Math.floor(recorded / DAY) * DAY) : null;
    const score = football.game === game ? football.score : ParkingStadium.scoreAt(game,recorded);
    const key = game ? `${game.id}:${football.mode}:${score?.label}:${score?.completed}` : '';
    if (key === gameNotice) return;
    gameNotice = key;
    $('game-note').hidden = !game;
    if (!game) return;
    const time = game.kickoff ?? game.scheduled;
    const timing = time == null ? 'Kickoff TBD' : `${game.kickoff ? 'Kickoff' : 'Scheduled'} ${kickoffTime.format(time * 1000)} ET`;
    const mode = gameModes[football.mode];
    const estimated = mode === 'Halftime' && !game.halftime || mode === 'Postgame' && !ParkingStadium.recordedFinish(game);
    const result = mode === 'Postgame' && game.result && (game.result === 'tie' ? 'Tie' : `UCF ${game.result}`);
    $('game-detail').textContent = [`UCF vs ${game.opponent}`, timing, mode && `${mode}${estimated ? ' (est.)' : ''}`, result].filter(Boolean).join(' · ');
    $('game-source').href = `https://www.espn.com/college-football/game/_/gameId/${game.id}`;
    const table=$('game-score');
    table.hidden=!score;
    if(!score) return;
    const caption=document.createElement('caption');
    caption.textContent=`${score.label}${score.estimated?' · timing estimated':''}`;
    const head=document.createElement('thead'), headings=head.insertRow();
    for(const label of ['Team',...score.periods.map((_,i)=>ParkingStadium.periodLabel(i)),'Total']) {
      const th=document.createElement('th'); th.scope='col'; th.textContent=label; headings.append(th);
    }
    const body=document.createElement('tbody');
    for(const [i,team] of ['UCF',score.away].entries()) {
      const row=body.insertRow(), th=document.createElement('th');
      th.scope='row'; th.textContent=team; row.append(th);
      for(const points of score.periods) row.insertCell().textContent=points?.[i]??'—';
      row.insertCell().textContent=score.total?.[i]??'—';
    }
    table.replaceChildren(caption,head,body);
  }

  function loadGames(schedule) {
    games = Object.values(schedule?.seasons ?? {}).flat().sort((a,b) => b.day - a.day);
    greekWins = ParkingGreekWalk.winEvents(games, ParkingStadium.recordedFinish);
    const observedDays = new Set((manifest.campusDays?.main ?? manifest.days).map(([t]) => t));
    const picker = $('games');
    for (const game of games) {
      gamesByDay.set(game.day, game);
      if (!observedDays.has(game.day)) continue;
      jumps.set(game.id, game);
      const time = game.kickoff ?? game.scheduled;
      const label = time == null ? 'time TBD' : `${kickoffTime.format(time * 1000)} ET`;
      picker.add(new Option(`${dateStr(game.day)} · ${game.opponent} · ${label}`, game.id));
    }
    picker.disabled = !jumps.size;
    picker.closest('label').hidden = !jumps.size;
    if (archiveCoverage) drawArchiveGames(archiveCoverage);
    if (day) drawDayGames(day.start);
    updateScene();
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
      const kickoff = game.kickoff ?? game.scheduled;
      const timing = kickoff == null ? 'Kickoff TBD' : `${kickoffTime.format(kickoff*1000)} ET`;
      const title = `${dateStr(game.day)} · UCF vs ${game.opponent} · ${timing}${observed ? '' : ' · No parking readings'}`;
      return gameRailMark(`game-pin${observed ? '' : ' no-readings'}`, title, position);
    }));
    $('game-legend').hidden = !markers.length;
  }

  function drawDayGames(start) {
    const rail = $('day-game-rail'), caption = $('day-game-caption');
    const bands = campus === 'main' ? ParkingStadium.dayGameBands(games,start) : [];
    const marks = [], labels = [];
    for (const band of bands) {
      const title = `UCF vs ${band.game.opponent}`;
      if (band.left === null) { labels.push(`${title} · Kickoff TBD`); continue; }
      const format = t => kickoffTime.format(t*1000);
      const endLabel = `${format(band.end)}${band.end >= start+DAY ? ' next day' : ''} ET`;
      const timing = band.kickoff === null ? `Continues until ${endLabel}` : `${format(band.start)}–${endLabel}`;
      const label = `${title} · ${timing}${band.estimated ? ' (est. finish)' : ''}`;
      marks.push(gameRailMark(`game-band${band.estimated?' estimated':''}`,label,band.left,band.right));
      if (band.kickoff !== null) marks.push(gameRailMark('game-kickoff',`${title} · ${band.game.kickoff == null ? 'Scheduled kickoff' : 'Kickoff'} ${format(band.start)} ET`,band.kickoff));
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
    for (let i = frame - 1; i >= 0 && i >= frame - 28; i--) {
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
  function selectFrame(i, data, j, nextPhase = 0, preferredCampus = campus) {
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
      updateScene(previous !== t - SLOT);
    }
    refreshCampusAvailability(t);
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
    setPlaying(false);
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
    setPlaying(false);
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
  async function seek(t, explain = false, game = null, preferredCampus = campus) {
    if (!manifest || !Number.isFinite(t)) return;
    const token = ++requestId;
    pending = true;
    try {
      const lookup = locate(manifest.months, game?.day ?? t);
      const data = await getMonth(lookup.month);
      if (token !== requestId) return;
      let j = Math.min(data.length - 1, lowerBound(data, game ? t : lookup.time));
      if (game) {
        const times = ParkingStadium.gameWindow(game);
        const {first, end} = dayWindow(data, game.day);
        if (first === end) return;
        if (times && (j >= end || data[j][0] > times.end)) {
          const before = j - 1;
          if (before >= first && data[before][0] >= times.arrival && data[before][0] < times.end) j = before;
        }
        j = Math.max(first, Math.min(end - 1, j));
      }
      const diff = data[j][0] - t;
      noteUntil = 0;
      if (game && (game.kickoff != null || game.scheduled != null) && Math.abs(diff) >= SLOT) {
        noteUntil = performance.now() + 4600;
        statusMessage(`NO KICKOFF READING · SHOWING ${stamp(data[j][0]).slice(11, 16)}`, true);
      } else if (explain && diff >= SLOT) noteJump(diff, 'NEXT READING');
      selectFrame(lookup.month, data, j, 0, game ? 'main' : preferredCampus);
      if (game) {
        focusGarage(null);
        scene?.focus('stadium');
      }
      $('load-message').hidden = true;
    } catch (error) {
      if (token === requestId) showError(error);
    } finally { if (token === requestId) pending = false; }
  }

  async function step(direction, automatic = false, carry = 0) {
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
      selectFrame(i, data, j, jump.skipped || last ? 0 : carry);
      $('load-message').hidden = true;
    } catch (error) {
      if (token === requestId) showError(error);
    } finally { if (token === requestId) pending = false; }
  }

  function GarageName(id) { return id.length === 1 ? `Garage ${id}` : `${id} Garage`; }
  function refreshCampusAvailability(t) {
    const tab = document.querySelector('[data-campus=downtown]');
    const button = $('jump-downtown'), note = $('downtown-history');
    const enabled = campusAt('downtown', t, downtownStart) === 'downtown';
    tab.disabled = !enabled;
    note.hidden = !manifest || enabled;
    button.hidden = enabled || !Number.isFinite(downtownStart);
    if (note.hidden) {
      tab.removeAttribute('title');
      tab.removeAttribute('aria-describedby');
      return;
    }
    const message = Number.isFinite(downtownStart) ?
      `Downtown readings begin ${shortDate.format(downtownStart * 1000)} at ${kickoffTime.format(downtownStart * 1000)}.` :
      manifest.firstSeen ? 'No Downtown readings in this archive.' : 'Re-export the archive to enable Downtown history.';
    $('downtown-start-note').textContent = message;
    tab.title = message;
    tab.setAttribute('aria-describedby', 'downtown-start-note');
    if (!button.hidden) button.title = `Jump to ${displayDate.format(downtownStart * 1000)}`;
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
      $('detail-info').textContent = selectedLot ? `${selectedLot} · Simulated surface parking` :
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
    if (playing && lastTick && !pending) {
      if (!canStep(1)) setPlaying(false);
      else {
        const progress = frameProgress(phase, now - lastTick, Number($('speed').value));
        if (progress.advance) {
          phase = .999;
          void step(1, true, progress.phase);
        } else phase = progress.phase;
      }
    }
    lastTick = now;
    if (now >= noteUntil && ready()) {
      const label = canStep(1) ? '15 MIN / FRAME · OUTAGES AUTO-SKIPPED' : 'END OF ARCHIVE';
      if (status.textContent !== label) statusMessage(label);
    }
    if (phase !== previousPhase && time() === previousTime) updateScene();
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
    for (const button of document.querySelectorAll('[data-campus]')) button.addEventListener('click', () => showCampus(button.dataset.campus));
    $('rotate-left').addEventListener('click', () => scene?.rotate(-1));
    $('rotate-right').addEventListener('click', () => scene?.rotate(1));
    $('zoom-in').addEventListener('click', () => scene?.zoomBy(1.28));
    $('zoom-out').addEventListener('click', () => scene?.zoomBy(1 / 1.28));
    $('focus-mall').addEventListener('click', () => { focusGarage(null); scene?.focus('mall'); });
    $('focus-scoreboard').addEventListener('click', event => {
      event.currentTarget.blur(); focusGarage(null); scene?.focus('scoreboard');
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
    $('reset').addEventListener('click', () => { focusGarage(null); scene?.reset(); });
    $('play').addEventListener('click', () => setPlaying(!playing));
    $('prev').addEventListener('click', () => { setPlaying(false); void step(-1); });
    $('next').addEventListener('click', () => { setPlaying(false); void step(1); });
    $('jump-downtown').addEventListener('click', () => { setPlaying(false); void seek(downtownStart, false, null, 'downtown'); });
    $('games').addEventListener('change', event => {
      const game = jumps.get(event.target.value);
      event.target.value = '';
      if (!game) return;
      setPlaying(false);
      const kickoff = game.kickoff ?? game.scheduled ?? game.day;
      void seek(kickoff, false, game);
    });
    $('date-jump').addEventListener('submit', jumpToDate);
    date.addEventListener('input', () => showDateError(''));
    range.addEventListener('input', () => { setPlaying(false); void seek(startDay + Number(range.value) * DAY, true); });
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
      debug: () => ({scene: scene?.debug(), manifest, football})
    };
    document.addEventListener('visibilitychange', () => { lastTick = 0; });
    requestAnimationFrame(tick);
    try {
      const schedule = readJSON('data/football-games.json').catch(() => readJSON('football-games.json')).catch(() => null);
      manifest = await readJSON('data/index.json');
      for (const [key, data] of Object.entries(window.UCFCampus)) {
        campusIndices[key] = manifest.garages.flatMap((id, i) => Object.hasOwn(data.garages, id) ? [i] : []);
      }
      downtownStart = firstReading(manifest.firstSeen, Object.keys(window.UCFCampus.downtown.garages));
      const first = manifest.months[0].first, last = manifest.months.at(-1).last;
      $('archive-range').textContent = `${dateStr(first)} → ${dateStr(last)}`;
      startDay = Math.floor(first / DAY) * DAY;
      dayCount = Math.floor(last / DAY) - Math.floor(first / DAY) + 1;
      range.max = dayCount - 1;
      refreshTimelines();
      const observer = new ResizeObserver(() => drawCalendar(archiveCoverage));
      observer.observe($('coverage'));
      loadGames(await schedule);
      await seek(manifest.recommended ?? first, false, null, hash.get('campus') === 'downtown' ? 'downtown' : 'main');
      if (hash.get('garage')) focusGarage(hash.get('garage'));
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) setPlaying(true);
    } catch (error) { showError(error); }
  }
  init().catch(showError);
})();
