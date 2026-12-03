const test = require('node:test');
const assert = require('node:assert/strict');
const {termAt} = require('./school-calendar.js');

const clock = (day, time = '12:00:00') => Date.parse(`${day}T${time}Z`) / 1000;

test('a regular weekday in the published Fall 2017 term has class', () => {
  assert.equal(termAt(clock('2017-08-21')), 'fall');
});

test('spring and fall use the full session rather than short sessions or finals', () => {
  for (const [day, expected] of [
    ['2016-09-12', 'fall'], ['2025-01-02', null], ['2025-01-06', 'spring'],
    ['2025-04-21', 'spring'], ['2025-04-22', null], ['2025-04-23', null],
    ['2024-11-26', 'fall'], ['2024-12-02', null], ['2026-12-03', 'fall'],
    ['2026-12-04', null],
  ]) assert.equal(termAt(clock(day)), expected, day);
});

test('summer uses Session C rather than shorter sessions or the May mini-term', () => {
  for (const [day, expected] of [
    ['2024-05-06', null], ['2024-05-13', 'summer'], ['2024-07-15', 'summer'],
    ['2024-08-02', 'summer'], ['2024-08-05', null],
    ['2026-05-12', null], ['2026-05-13', 'summer'], ['2026-07-31', 'summer'],
  ]) assert.equal(termAt(clock(day)), expected, day);
});

test('weekends and the first instant of a new day use the recorded Orlando clock', () => {
  assert.equal(termAt(clock('2017-08-21', '00:00:00')), 'fall');
  assert.equal(termAt(clock('2017-08-26', '00:00:00')), null);
  assert.equal(termAt(clock('2017-08-27', '23:59:59')), null);
});

test('published full-day holidays are excluded, including observed and extended dates', () => {
  for (const [day, expected] of [
    ['2017-11-10', null], ['2026-01-19', null], ['2025-05-26', null],
    ['2024-07-03', 'summer'], ['2024-07-04', null], ['2024-07-05', null], ['2024-07-08', 'summer'],
    ['2026-07-03', null], ['2024-09-02', null], ['2024-11-11', null],
  ]) assert.equal(termAt(clock(day)), expected, day);
});

test('spring break follows each year’s published dates, including April 2021', () => {
  for (const [day, expected] of [
    ['2017-03-13', null], ['2021-03-15', 'spring'],
    ['2021-04-09', 'spring'], ['2021-04-12', null], ['2021-04-16', null], ['2021-04-19', 'spring'],
    ['2026-03-13', 'spring'], ['2026-03-16', null], ['2026-03-20', null], ['2026-03-23', 'spring'],
  ]) assert.equal(termAt(clock(day)), expected, day);
});

test('Thanksgiving follows the published break, including untagged no-class Wednesdays', () => {
  for (const [day, expected] of [
    ['2017-11-22', 'fall'], ['2017-11-23', null], ['2017-11-24', null],
    ['2019-11-27', null], ['2023-11-22', null],
    ['2026-11-20', 'fall'], ['2026-11-23', null], ['2026-11-27', null], ['2026-11-30', 'fall'],
  ]) assert.equal(termAt(clock(day)), expected, day);
});

test('Spring 2020 stops after spring break when UCF moved classes online', () => {
  assert.equal(termAt(clock('2020-03-06')), 'spring');
  assert.equal(termAt(clock('2020-03-16')), null);
  assert.equal(termAt(clock('2020-04-20')), null);
});

test('Summer 2020 does not generate class-day activity', () => {
  assert.equal(termAt(clock('2020-05-11')), null);
  assert.equal(termAt(clock('2020-07-31')), null);
});

test('Fall 2020 allows campus class days until the post-Thanksgiving move online', () => {
  assert.equal(termAt(clock('2020-08-24')), 'fall');
  assert.equal(termAt(clock('2020-11-24')), 'fall');
  assert.equal(termAt(clock('2020-11-25')), null);
  assert.equal(termAt(clock('2020-11-30')), null);
  assert.equal(termAt(clock('2020-12-04')), null);
});

test('unknown calendar years and invalid clocks are not assumed to be class days', () => {
  for (const time of [clock('2015-09-14'), clock('2027-09-13'), undefined, null,
    NaN, Infinity, Number.MAX_VALUE, '1796075100']) {
    assert.equal(termAt(time), null, String(time));
  }
});
