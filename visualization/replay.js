'use strict';

const ParkingReplay = (() => {
  const SLOT = 900;
  const DAY = 86400;

  function parseDate(value) {
    const text = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
    const time = Date.parse(`${text}T00:00:00Z`);
    return Number.isFinite(time) && new Date(time).toISOString().startsWith(text) ? time / 1000 : null;
  }

  function lowerBound(items, value, key = item => item[0]) {
    let left = 0, right = items.length;
    while (left < right) {
      const mid = (left + right) >>> 1;
      if (key(items[mid]) < value) left = mid + 1;
      else right = mid;
    }
    return left;
  }

  function locate(months, time) {
    const month = Math.min(months.length - 1, lowerBound(months, time, m => m.last));
    const {first, last} = months[month];
    return { month, time: Math.min(last, Math.max(first, time)) };
  }

  function advance(current, next) {
    return next === undefined ? null : {time: next, skipped: Math.max(0, Math.abs(next - current) - SLOT)};
  }

  function coverage(days, start, count) {
    const values = new Uint8Array(count);
    for (const [day, frames] of days) {
      const i = Math.floor((day - start) / DAY);
      if (i >= 0 && i < count) values[i] = frames;
    }
    return values;
  }

  function flows(samples) {
    let ins = 0, outs = 0, measured = false;
    for (const sample of samples) {
      if (sample && sample[2] != null && sample[3] != null) {
        ins += sample[2]; outs += sample[3]; measured = true;
      }
    }
    return measured ? [ins, outs] : null;
  }

  function dayWindow(frames, time) {
    const start = Math.floor(time / DAY) * DAY;
    const first = lowerBound(frames, start);
    const end = lowerBound(frames, start + DAY);
    const slots = new Uint8Array(DAY / SLOT);
    for (let i = first; i < end; i++) slots[Math.floor((frames[i][0] - start) / SLOT)] = 1;
    return {start, first, end, slots};
  }

  function firstReading(firstSeen, garages) {
    const first = Math.min(...garages.map(id => firstSeen?.[id]).filter(Number.isFinite));
    return Number.isFinite(first) ? first : null;
  }

  function hasStarted(firstSeen, id, time) {
    if (!firstSeen) return true; // Legacy exports cannot distinguish pre-history from an outage.
    return Number.isFinite(firstSeen[id]) && Number.isFinite(time) && time >= firstSeen[id];
  }

  function campusAt(preferred, time, downtownStart) {
    return preferred === 'downtown' && Number.isFinite(downtownStart) && Number.isFinite(time) && time >= downtownStart
      ? 'downtown' : 'main';
  }

  function downtownSwitchTime(time, first) {
    if (!Number.isFinite(first)) return null;
    return Number.isFinite(time) ? Math.max(time, first) : first;
  }

  function campusActivity(frames, {start, first, end}, indices) {
    const activity = new Uint8Array(DAY / SLOT);
    for (let i = first; i < end; i++) {
      const row = frames[i], samples = indices.map(k => row[k + 1]);
      if (!samples.some(Boolean)) continue;
      const movement = flows(samples);
      const total = movement ? movement[0] + movement[1] : 0;
      activity[Math.floor((row[0] - start) / SLOT)] = total >= 40 ? 4 : total >= 10 ? 3 : total > 0 ? 2 : 1;
    }
    return activity;
  }

  function dayFrame(frames, {start, first, end}, slot) {
    if (first === end) return -1;
    const time = start + slot * SLOT;
    const after = lowerBound(frames, time);
    if (after <= first) return first;
    if (after >= end) return end - 1;
    return time - frames[after - 1][0] < frames[after][0] - time ? after - 1 : after;
  }

  function leadInFrame(frames, arrival, {first, end}) {
    const stop = Math.min(end, lowerBound(frames, arrival));
    if (stop <= first) return null;
    const target = arrival - SLOT;
    const next = lowerBound(frames, target);
    const previous = Math.min(stop, next) - 1;
    // A reading covers the rest of its slot, but not a gap beyond that slot.
    const offset = previous >= first ? target - frames[previous][0] : Infinity;
    if (frames[next]?.[0] !== target && offset < SLOT) return {index:previous, phase:offset / SLOT};
    return {index:Math.max(first, Math.min(stop - 1, next)), phase:0};
  }

  function daylight(time) {
    if (!Number.isFinite(time)) return {light: 1, period: 'Day'};
    const hour = ((time % DAY + DAY) % DAY) / 3600;
    const smooth = x => x * x * (3 - 2 * x);
    if (hour < 5 || hour >= 20) return {light: 0, period: 'Night'};
    if (hour < 7) return {light: smooth((hour - 5) / 2), period: 'Dawn'};
    if (hour < 18) return {light: 1, period: 'Day'};
    return {light: smooth((20 - hour) / 2), period: 'Dusk'};
  }

  function frameProgress(phase, elapsedMs, speed) {
    const progress = phase + Math.min(250, elapsedMs) * speed / 650;
    // Carry refresh jitter forward, but never skip an observed frame to catch up.
    return progress >= 1 ? {advance: true, phase: Math.min(.999, progress - 1)} : {advance: false, phase: progress};
  }

  return {SLOT, DAY, lowerBound, locate, advance, coverage, flows, firstReading, hasStarted, campusAt, campusActivity, downtownSwitchTime,
    dayWindow, dayFrame, leadInFrame, daylight, frameProgress, parseDate};
})();

if (typeof module !== 'undefined') module.exports = ParkingReplay;
