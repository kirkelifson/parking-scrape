'use strict';

const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {test} = require('node:test');
const vm = require('node:vm');
const baseball = require('./baseball.js');

const DAY = Date.UTC(2025, 2, 1) / 1000;
const START = DAY + 13 * 3600;
const game = (overrides = {}) => ({id:'1', sport:'mens-baseball', day:DAY, scheduled:START,
  result:'win', opponent:'Florida', score:[3, 2], ...overrides});

test('identifies only baseball records and exposes one-based inning headers', () => {
  assert.equal(baseball.isBaseball(game()), true);
  assert.equal(baseball.isBaseball({sport:'mens-basketball'}), false);
  assert.equal(baseball.isBaseball(null), false);
  assert.equal(baseball.periodLabel(0), '1');
  assert.equal(baseball.periodLabel(10), '11');
});

test('exposes the same API without CommonJS in subsequent classic scripts', () => {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(require.resolve('./baseball.js'), 'utf8'), context);
  const browserApi = vm.runInContext('Object.keys(ParkingBaseball).sort().join(",")', context);
  assert.equal(browserApi, Object.keys(baseball).sort().join(','));
});

const innings = count => Array.from({length:count}, (_, i) => i === 0 ? [3, 2] : [0, 0]);

test('derives a window from first pitch and recorded final without a halftime', () => {
  const record = game({kickoff:START + 180, final:START + 9000});
  const window = baseball.gameWindow(record);
  assert.deepEqual(window, {arrival:START - 3420, kickoff:START + 180, halftime:null,
    end:record.final, clear:record.final + 2700});
  assert.equal(baseball.recordedFinish(record), record.final);
});

test('estimates duration from baseball innings, including shortened games and extras', () => {
  for (const count of [5, 7, 9, 11]) {
    const record = game({linescore:{periods:innings(count)}});
    assert.equal(baseball.gameWindow(record).end, START + count * 1200);
    assert.equal(baseball.recordedFinish(record), undefined);
  }
  assert.equal(baseball.gameWindow(game()).end, START + 9 * 1200);
});

test('accepts a recorded last inning end even when earlier inning times are missing', () => {
  const end = START + 7200;
  const record = game({linescore:{periods:innings(5), ends:[START + 900, null, null, null, end]}});
  assert.equal(baseball.recordedFinish(record), end);
  assert.equal(baseball.gameWindow(record).end, end);
});

test('does not assign an estimated final earlier than a late observed inning', () => {
  const late = START + 12000;
  const record = game({linescore:{periods:innings(5), ends:[null, null, null, late, null]}});
  assert.equal(baseball.gameWindow(record).end, late + 1200);
});

test('never fabricates first pitch from a recorded finish or day', () => {
  const record = game({scheduled:undefined, final:START + 9000});
  assert.equal(baseball.gameWindow(record), null);
  assert.equal(baseball.recordedFinish(record), record.final);
  assert.equal(baseball.gameWindow(game({scheduled:undefined})), null);
  assert.equal(baseball.gameWindow(game({final:START - 10})), null);
});

test('reveals asymmetric scores only at recorded inning ends', () => {
  const record = game({kickoff:START, linescore:{periods:[[2, 0], [0, 2], [1, 0]],
    ends:[START + 600, START + 1300, START + 2400]}});
  assert.deepEqual(baseball.scoreAt(record, START - 1), {away:'Florida', label:'PREGAME',
    periods:[null, null, null], total:null, completed:0, periodOnly:false, estimated:false});
  assert.deepEqual(baseball.scoreAt(record, START + 599).total, [0, 0]);
  assert.deepEqual(baseball.scoreAt(record, START + 600), {away:'Florida', label:'END INNING 1',
    periods:[[2, 0], null, null], total:[2, 0], completed:1, periodOnly:true, estimated:false});
  assert.deepEqual(baseball.scoreAt(record, START + 1299).total, [2, 0]);
  assert.deepEqual(baseball.scoreAt(record, START + 1300).total, [2, 2]);
  assert.deepEqual(baseball.scoreAt(record, START + 2400), {away:'Florida', label:'FINAL',
    periods:[[2, 0], [0, 2], [1, 0]], total:[3, 2], completed:3, periodOnly:false, estimated:false});
});

test('anchors estimated inning gaps to observed checkpoints without inventing runs', () => {
  const record = game({kickoff:START, final:START + 5400, linescore:{periods:[[1, 0], [0, 2], [1, 0], [1, 0]],
    ends:[null, START + 2000, null, null]}});
  assert.equal(baseball.scoreAt(record, START + 999).completed, 0);
  assert.equal(baseball.scoreAt(record, START + 1000).estimated, true);
  assert.equal(baseball.scoreAt(record, START + 2000).estimated, false);
  assert.deepEqual(baseball.scoreAt(record, START + 3699).total, [1, 2]);
  assert.deepEqual(baseball.scoreAt(record, START + 3700).total, [2, 2]);
  assert.equal(baseball.scoreAt(record, START + 3700).estimated, true);
  assert.equal(baseball.scoreAt(record, START + 5400).estimated, false);
});

test('keeps a skipped last bottom distinct from a played zero-run half', () => {
  const record = game({linescore:{periods:[[3, 0], [null, 2]]}});
  const score = baseball.scoreAt(record, baseball.gameWindow(record).end);
  assert.deepEqual(score.periods, [[3, 0], [null, 2]]);
  assert.deepEqual(score.total, [3, 2]);
  assert.equal(score.estimated, true);
});

test('rejects unreconciled or malformed inning lines and falls back to final only', () => {
  for (const periods of [[[3, 0]], [[null, 0], [3, 2]], [[3, null], [0, 2]],
    [[3, 2], [-1, 0]], [[3, 2], [0.5, 0]], [[3, 2], ,], [[3, 2, 0]], [[3, 2], ['0', 0]]]) {
    const record = game({linescore:{periods, ends:[START + 20, START + 30]}});
    const end = baseball.gameWindow(record).end;
    assert.equal(baseball.recordedFinish(record), undefined);
    assert.equal(baseball.scoreAt(record, end - 1), null);
    assert.deepEqual(baseball.scoreAt(record, end), {away:'Florida', label:'FINAL', periods:[],
      total:[3, 2], completed:0, periodOnly:false, estimated:true});
  }
});

test('accepts a called tie with a reconciled, unplayed last bottom', () => {
  const record = game({result:'tie', score:[2, 2], linescore:{periods:[[2, 0], [null, 2]]}});
  assert.deepEqual(baseball.scoreAt(record, baseball.gameWindow(record).end).periods, [[2, 0], [null, 2]]);
});

test('shows a date-only final as an untimed result and gates a recorded finish on its timestamp', () => {
  const clockless = game({scheduled:undefined});
  assert.equal(baseball.scoreAt(clockless, DAY - 1), null);
  assert.deepEqual(baseball.scoreAt(clockless, DAY), {away:'Florida', label:'FINAL', periods:[],
    total:[3, 2], completed:0, periodOnly:false, estimated:false});
  const timedFinal = game({scheduled:undefined, final:START + 4200});
  assert.equal(baseball.scoreAt(timedFinal, timedFinal.final - 1), null);
  assert.equal(baseball.scoreAt(timedFinal, timedFinal.final).estimated, false);
});

test('does not report a final until the explicit finish when the last inning ended earlier', () => {
  const record = game({kickoff:START, final:START + 1300, linescore:{periods:[[3, 2]], ends:[START + 1200]}});
  assert.equal(baseball.scoreAt(record, START + 1200).label, 'END INNING 1');
  assert.equal(baseball.scoreAt(record, START + 1300).label, 'FINAL');
});

test('replays the pregame, play, postgame, and quiet window edges', () => {
  const record = game({kickoff:START, final:START + 7200});
  const window = baseball.gameWindow(record);
  for (const [clock, mode] of [[window.arrival - 1, 'quiet'], [window.arrival, 'pregame'],
    [window.kickoff, 'play'], [window.end, 'postgame'], [window.clear, 'quiet']]) {
    assert.equal(baseball.gameAt([record], clock).mode, mode);
  }
  const post = baseball.gameAt([record], window.end);
  assert.equal(post.game, record);
  assert.equal(post.sinceFinal, 0);
  assert.equal(post.estimated, false);
  assert.equal(post.score.label, 'FINAL');
});

test('flags estimated mode timing and defaults without a recorded finish', () => {
  const record = game();
  assert.equal(baseball.gameAt([record], START - 100).estimated, true);
  assert.equal(baseball.gameAt([record], START).estimated, true);
  const post = baseball.gameAt([record], baseball.gameWindow(record).end);
  assert.equal(post.estimated, true);
  assert.equal(post.score.estimated, true);
});

test('selects doubleheader windows by mode priority and nearest first pitch', () => {
  const first = game({kickoff:START, final:START + 7200});
  const second = game({id:'2', kickoff:START + 9000, final:START + 16200});
  assert.equal(baseball.gameAt([second, first], START + 6600).game, first);
  assert.equal(baseball.gameAt([second, first], START + 8000).game, first);
  assert.equal(baseball.gameAt([first, second], START + 9000).game, second);
  assert.equal(baseball.gameAt([second], START + 8000).mode, 'pregame');
  const overlap = game({id:'3', kickoff:START + 6900, final:START + 14400});
  assert.equal(baseball.gameAt([first, overlap], START + 7100).game, overlap);
});

test('returns archived clockless finals on their day without inventing a postgame window', () => {
  const record = game({scheduled:undefined});
  const at = baseball.gameAt([record], START);
  assert.equal(at.game, record);
  assert.equal(at.mode, 'quiet');
  assert.equal(at.timing, null);
  assert.equal(at.score.label, 'FINAL');
  assert.equal(baseball.gameAt([record], DAY + 86400).game, undefined);
  assert.equal(baseball.gameAt([record], undefined).game, undefined);
  const timed = game({id:'2', kickoff:START, final:START + 7200});
  assert.equal(baseball.gameAt([record, timed], START).game, timed);
  assert.equal(baseball.gameAt([game({sport:'mens-basketball'})], START).mode, 'quiet');
});

test('keeps an overnight game active after the archive day changes', () => {
  const record = game({kickoff:DAY + 85000, final:DAY + 92000});
  assert.equal(baseball.gameAt([record], DAY + 86400).mode, 'play');
  assert.equal(baseball.gameAt([record], DAY + 92000).mode, 'postgame');
});

test('the suspended Wichita State opener has no continuous replay or final on May 18', () => {
  const record = require('./baseball-games.json').seasons['2023'].find(game => game.id === 'ucf-baseball-1127');
  const start = Date.UTC(2023, 4, 18, 18, 4) / 1000;
  const completion = Date.UTC(2023, 4, 19) / 1000;
  assert.equal(record.kickoff, start);
  for (const clock of [start, start + 20 * 60, completion - 1]) {
    assert.equal(baseball.scoreAt(record, clock), null);
    assert.equal(baseball.gameAt([record], clock).mode, 'quiet');
  }
  assert.equal(baseball.gameWindow(record), null);
  assert.equal(baseball.recordedFinish(record), undefined);
  const at = baseball.gameAt([record], completion + 16 * 3600);
  assert.equal(at.game, record);
  assert.equal(at.mode, 'quiet');
  assert.equal(at.score.label, 'FINAL');
  assert.equal(at.score.estimated, false);
  assert.deepEqual(at.score.total, [16, 15]);
});
