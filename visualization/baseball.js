/* Historical baseball timing and inning-end score checkpoints. */
'use strict';
const ParkingBaseball = (() => {
  const isBaseball = game => game?.sport === 'mens-baseball';
  const periodLabel = index => String(index + 1);
  const HOUR = 3600, DAY = 24 * HOUR;
  const ARRIVAL = HOUR, DEPARTURE = 45 * 60;

  const INNING_ESTIMATE = 20 * 60, REGULATION = 9;
  const finite = Number.isFinite;
  const runs = value => Number.isSafeInteger(value) && value >= 0;
  const finalPair = pair => Array.isArray(pair) && pair.length === 2 && runs(pair[0]) && runs(pair[1]);
  const add = ([h, a], [home, away]) => [h + (home ?? 0), a + away];
  const data = new WeakMap();

  function validLine(game, total) {
    const periods = game.linescore?.periods;
    if (!total || !Array.isArray(periods) || !periods.length) return null;
    for (const [i, pair] of periods.entries()) {
      const skippedBottom = i === periods.length - 1 && pair?.[0] === null &&
        Array.isArray(pair) && pair.length === 2 && runs(pair[1]);
      if (!skippedBottom && !finalPair(pair)) return null;
    }
    const [home, away] = periods.reduce(add, [0, 0]);
    return home === total[0] && away === total[1] ? periods : null;
  }

  function prepare(game) {
    if (data.has(game)) return data.get(game);
    const total = finalPair(game.score) ? game.score : null;
    const periods = validLine(game, total), count = periods?.length ?? 0;
    const completionDay = game.completionDay ?? game.day;
    const actualStart = finite(game.kickoff) ? game.kickoff : undefined;
    // A documented suspension preserves first pitch but cannot anchor a continuous replay.
    if (completionDay > game.day) {
      const finish = finite(game.final) && game.final >= completionDay ? game.final : undefined;
      const record = {total, periods, finish, timing:null, completionDay};
      data.set(game, record);
      return record;
    }
    const actualEnd = finite(game.final) && game.final > (actualStart ?? -Infinity) ? game.final : undefined;
    const stamps = Array.isArray(game.linescore?.ends) ? game.linescore.ends : [];
    const exact = Array(count).fill(null);
    // Keep only plausible, ordered stamps. Walk back from the strongest end anchor.
    let next = Infinity;
    for (let i = count - 1; i >= 0; i--) {
      const t = stamps[i];
      if (finite(t) && t > (actualStart ?? -Infinity) && t <= (actualEnd ?? Infinity) && t < next) {
        exact[i] = t;
        next = t;
      }
    }
    const finish = actualEnd ?? exact.at(-1) ?? undefined;
    const kickoff = actualStart ?? game.scheduled;
    const scheduledCompatible = kickoff < Math.min(finish ?? Infinity, next);
    let timing = null;
    if (finite(kickoff) && scheduledCompatible) {
      const last = exact.findLastIndex(finite);
      const baseline = kickoff + (count || REGULATION) * INNING_ESTIMATE;
      const end = finish ?? (last < 0 ? baseline : Math.max(baseline, exact[last] + (count - 1 - last) * INNING_ESTIMATE));
      timing = {arrival:kickoff - ARRIVAL, kickoff, halftime:null, end, clear:end + DEPARTURE};
    }
    const record = {total, periods, exact, finish, timing, completionDay, startEstimated:actualStart === undefined};
    data.set(game, record);
    return record;
  }

  const gameWindow = game => isBaseball(game) ? prepare(game).timing : null;
  const recordedFinish = game => isBaseball(game) ? prepare(game).finish : undefined;

  function inningBounds(record) {
    const {timing, exact} = record;
    const endIndex = exact.length - 1;
    const bounds = [];
    let leftIndex = -1, left = timing.kickoff;
    for (let i = 0; i <= endIndex; i++) {
      const right = exact[i] ?? (i === endIndex ? timing.end : null);
      if (right === null) continue;
      // Fill missing checkpoints between anchors, never inventing individual plays.
      for (let j = leftIndex + 1; j < i; j++) {
        bounds[j] = left + (right - left) * (j - leftIndex) / (i - leftIndex);
      }
      bounds[i] = right;
      leftIndex = i;
      left = right;
    }
    return bounds;
  }

  function scoreAt(game, clock) {
    if (!isBaseball(game) || !finite(clock)) return null;
    const record = prepare(game);
    const {total, periods, timing, finish, exact, startEstimated, completionDay} = record;
    if (!total) return null;
    const end = timing?.end ?? finish;
    if (end === undefined && clock < completionDay) return null;
    const away = game.opponent || 'OPP';
    if (end === undefined || clock >= end) {
      return {away, label:'FINAL', periods:periods ?? [], total, completed:periods?.length ?? 0,
        periodOnly:false, estimated:finite(end) && finish === undefined};
    }
    if (!periods || !timing) return null;
    if (clock < timing.kickoff) {
      return {away, label:'PREGAME', periods:periods.map(() => null), total:null, completed:0,
        periodOnly:false, estimated:startEstimated};
    }
    const bounds = record.bounds ??= inningBounds(record);
    const completed = bounds.findLastIndex(t => t <= clock) + 1;
    const label = completed ? `END INNING ${periodLabel(completed - 1)}` :
      clock === timing.kickoff ? 'FIRST PITCH' : 'INNING 1';
    return {away, label, periods:periods.map((pair, i) => i < completed ? pair : null),
      total:periods.slice(0, completed).reduce(add, [0, 0]), completed, periodOnly:true,
      estimated:completed ? exact[completed - 1] === null : startEstimated};
  }

  const QUIET = Object.freeze({mode:'quiet', score:null});
  const modes = ['quiet', 'pregame', 'postgame', 'play'];

  function gameAt(games, clock) {
    if (!finite(clock)) return QUIET;
    const day = Math.floor(clock / DAY) * DAY;
    let match, fallback, priority = 0, distance = Infinity;
    // A caller can pin one game by passing only that record. Otherwise use stadium's overlap order.
    for (const game of games) {
      if (!isBaseball(game)) continue;
      const record = prepare(game), {timing} = record;
      if (!timing) {
        if (record.completionDay === day && record.total && (record.finish === undefined || clock >= record.finish)) {
          if (!fallback || (record.finish ?? -Infinity) > (fallback.finish ?? -Infinity)) {
            fallback = {game, finish:record.finish};
          }
        }
        continue;
      }
      if (clock < timing.arrival || clock >= timing.clear) continue;
      const rank = clock < timing.kickoff ? 1 : clock >= timing.end ? 2 : 3;
      const offset = Math.abs(clock - timing.kickoff);
      if (rank < priority || (rank === priority && offset >= distance)) continue;
      match = {game, record};
      priority = rank;
      distance = offset;
    }
    if (!match) return fallback ? {game:fallback.game, mode:'quiet', timing:null,
      score:scoreAt(fallback.game, clock), estimated:false} : QUIET;
    const {game, record:{timing, startEstimated, finish}} = match;
    const mode = modes[priority];
    const state = {game, mode, timing, score:scoreAt(game, clock), phase:(clock - timing.kickoff) / HOUR,
      estimated:mode === 'pregame' ? startEstimated : finish === undefined || (mode === 'play' && startEstimated)};
    if (mode === 'postgame') state.sinceFinal = clock - timing.end;
    return state;
  }

  return {isBaseball, periodLabel, gameWindow, recordedFinish, scoreAt, gameAt};
})();

if (typeof module !== 'undefined') module.exports = ParkingBaseball;
