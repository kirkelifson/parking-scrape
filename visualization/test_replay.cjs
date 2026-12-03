const test = require('node:test');
const assert = require('node:assert/strict');
const { locate, advance, coverage, flows, firstReading, hasStarted, campusAt, campusActivity, downtownSwitchTime,
  daylight, dayWindow, dayFrame, leadInFrame, frameProgress, parseDate, DAY, SLOT } = require('./replay.js');

const months = [{first: 900, last: 2700}, {first: 90000, last: 91800}];

test('a typed date uses midnight on the recorded clock, not local time', () => {
  assert.equal(parseDate(' 2024-02-29 '), Date.UTC(2024, 1, 29) / 1000);
});

test('a typed date must be complete and cannot roll into a different month', () => {
  for (const value of ['', '2025-09-', '2025-2-09', '2025-02-29', '2025-04-31', '2025-13-01']) {
    assert.equal(parseDate(value), null, value);
  }
});

test('seeking a calendar outage lands at the next observation', () => {
  assert.deepEqual(locate(months, 50000), {month: 1, time: 90000});
  assert.deepEqual(locate(months, 1890), {month: 0, time: 1890});
  assert.deepEqual(locate(months, Infinity), {month: 1, time: 91800});
});

test('a 15-minute step skips unobserved slots and reports only omitted time', () => {
  assert.deepEqual(advance(900, 2700), {time: 2700, skipped: 900});
  assert.deepEqual(advance(2700, 90000), {time: 90000, skipped: 86400});
  assert.deepEqual(advance(90000, 90900), {time: 90900, skipped: 0});
  assert.equal(advance(91800, undefined), null);
});

test('calendar coverage leaves out missing days rather than treating them as quiet', () => {
  assert.deepEqual([...coverage([[0, 96], [172800, 48]], 0, 3)], [96, 0, 48]);
});

test('Downtown unlocks at either garage’s first valid bin and seeking back falls back without moving time', () => {
  const starts={Amelia:DAY+SLOT,Parramore:2*DAY,B:null};
  assert.equal(firstReading(starts,['Amelia','Parramore']),DAY+SLOT);
  assert.equal(firstReading({Amelia:null,Parramore:DAY},['Amelia','Parramore']),DAY);
  assert.equal(firstReading(starts,['B']),null);
  assert.equal(hasStarted(starts,'B',Infinity),false);
  assert.equal(hasStarted(starts,'Parramore',DAY+SLOT),false);
  assert.equal(hasStarted(starts,'Amelia',DAY+SLOT),true);
  assert.equal(campusAt('downtown',DAY+SLOT-1,DAY+SLOT),'main');
  assert.equal(campusAt('downtown',DAY+SLOT,DAY+SLOT),'downtown');
  assert.equal(campusAt('main',2*DAY,DAY+SLOT),'main');
});

test('explicit Downtown navigation jumps to its first frame, not when already in range', () => {
  assert.equal(downtownSwitchTime(DAY,DAY+SLOT),DAY+SLOT);
  assert.equal(downtownSwitchTime(2*DAY,DAY+SLOT),2*DAY);
  assert.equal(downtownSwitchTime(undefined,DAY+SLOT),DAY+SLOT);
  assert.equal(downtownSwitchTime(DAY,null),null);
});

test('daily activity uses the selected campus and does not turn missing readings into zero flow', () => {
  const rows=[[DAY,[4,10,0,0],null], [DAY+SLOT,null,[0,10,null,null]],
    [DAY+2*SLOT,[3,10,2,0],[42,100,40,0]], [DAY+3*SLOT,[3,10,null,null],null]];
  const {first,end,start}=dayWindow(rows,DAY);
  assert.deepEqual([...campusActivity(rows,{first,end,start},[0]).slice(0,4)],[1,0,2,1]);
  assert.deepEqual([...campusActivity(rows,{first,end,start},[1]).slice(0,4)],[0,1,4,0]);
});

test('a real zero flow is different from no comparable measurements', () => {
  assert.deepEqual(flows([[10, 20, null, null], null]), null);
  assert.deepEqual(flows([[5, 20, 0, 0], null]), [0, 0]);
  assert.deepEqual(flows([[5, 20, 2, 3], [5, 20, 0, 6], [6, 20, null, null]]), [2, 9]);
});

test('daylight follows the recorded wall clock, with smooth dawn and dusk', () => {
  const at = hour => daylight(DAY * 20 + hour * 3600);
  assert.deepEqual(at(0), {light: 0, period: 'Night'});
  assert.deepEqual(at(6), {light: .5, period: 'Dawn'});
  assert.deepEqual(at(12), {light: 1, period: 'Day'});
  assert.deepEqual(at(19), {light: .5, period: 'Dusk'});
  assert.deepEqual(at(24), at(0));
  assert.ok(at(5 + 1/3600).light > 0 && at(5 + 1/3600).light < .000001);
  assert.ok(at(20 - 1/3600).light > 0 && at(20 - 1/3600).light < .000001);
  assert.deepEqual(daylight(-3600), at(23));
  assert.deepEqual(daylight(undefined), at(12));
});

test('day coverage marks only observed slots within the recorded date', () => {
  const rows = [[DAY - SLOT], [DAY + SLOT], [DAY + 5 * SLOT], [2 * DAY]];
  const {start, first, end, slots} = dayWindow(rows, DAY + 1);
  assert.deepEqual({start, first, end}, {start: DAY, first: 1, end: 3});
  assert.equal(slots.length, 96);
  assert.deepEqual([...slots.keys()].filter(i => slots[i]), [1, 5]);
  assert.ok(dayWindow(rows, 3 * DAY).slots.every(value => value === 0));
});

test('a day scrub selects the closest real reading without leaving that day', () => {
  const rows = [[DAY - SLOT], [DAY + SLOT], [DAY + 5 * SLOT], [2 * DAY]];
  const window = dayWindow(rows, DAY);
  assert.equal(dayFrame(rows, window, 0), 1);
  assert.equal(dayFrame(rows, window, 2), 1);
  assert.equal(dayFrame(rows, window, 3), 2);
  assert.equal(dayFrame(rows, window, 95), 2);
  assert.equal(dayFrame(rows, dayWindow(rows, 3 * DAY), 20), -1);
});

test('an event lead-in starts one slot before arrivals, including off-grid arrival times', () => {
  const rows = [[DAY+SLOT], [DAY+2*SLOT], [DAY+3*SLOT], [DAY+4*SLOT]];
  const day = dayWindow(rows, DAY);
  assert.deepEqual(leadInFrame(rows, DAY+3*SLOT, day), {index:1, phase:0});
  assert.deepEqual(leadInFrame(rows, DAY+3.5*SLOT, day), {index:1, phase:.5});
});

test('an event lead-in never skips to arrival when an earlier reading exists', () => {
  const rows = [[DAY-SLOT], [DAY+SLOT], [DAY+5*SLOT], [DAY+6*SLOT]];
  const day = dayWindow(rows, DAY);
  assert.deepEqual(leadInFrame(rows, DAY+5*SLOT, day), {index:1, phase:0});
  assert.equal(leadInFrame(rows, DAY+SLOT, day), null, 'no pre-arrival reading on the game date');
});

test('fractional progress carries across adjacent readings at default and slower speeds', () => {
  const almost = frameProgress(.9, 130, 1);
  assert.equal(almost.advance, true);
  assert.ok(Math.abs(almost.phase - .1) < 1e-12);
  assert.deepEqual(frameProgress(0, 130, .5), {advance: false, phase: .1});
});

test('a slow render never advances past slots without showing their readings', () => {
  assert.deepEqual(frameProgress(.9, 160, 32), {advance: true, phase: .999});
});
