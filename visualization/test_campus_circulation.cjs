const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildRoutes, createJourneys} = require('./traffic.js');
global.window = {};
require('./campus.js');
const campus = window.UCFCampus.main;
const routes = buildRoutes(campus);

function circulationDistance(route, roads) {
  return route.segments.reduce((sum, seg) => sum + (roads.includes(seg.roadIndex) ? seg.len : 0), 0);
}

test('campus passes take real directed roads around the academic core, not closed inner circles', () => {
  const {andromeda, gemini} = routes.circulation;
  assert.ok(andromeda.length >= 2, 'multiple approaches to Andromeda Loop North');
  assert.ok(gemini.length >= 2, 'multiple approaches around Gemini Boulevard');
  for (const route of andromeda) {
    assert.ok(circulationDistance(route, [16, 38]) >= 100, 'drives the inner southern loop, not just its entrance');
    assert.ok(circulationDistance(route, [10, 17, 20, 25, 26]) > 0, 'joins the outer ring');
  }
  for (const route of gemini) {
    assert.ok(circulationDistance(route, [8, 9, 10, 11, 13, 17, 20, 25, 26, 42, 44]) >= 880);
    assert.ok(circulationDistance(route, [8, 9, 25, 26, 42, 44]) > 200, 'covers the north or west leg');
    assert.ok(circulationDistance(route, [10, 11, 13, 17, 20]) > 200, 'covers the south or east leg');
  }
  assert.ok(gemini.some(route => circulationDistance(route, [8, 9]) > 500), 'includes a north/east trip');
  assert.ok(gemini.some(route => circulationDistance(route, [25, 26]) > 200), 'includes a west/south trip');
  for (const route of [...andromeda, ...gemini]) {
    assert.ok(route.through);
    assert.equal(new Set(route.points.map(String)).size, route.points.length, 'no mid-trip U-turn or repeated junction');
    assert.ok(route.segments.every(seg => seg.roadIndex !== undefined || seg.len <= 1.8), 'no unmapped gap is bridged');
    for (const p of [route.points[0], route.points.at(-1)]) {
      assert.ok(Math.abs(Math.max(...p.map(Math.abs)) - 910) < 1, 'enters and leaves the map');
    }
  }
});

test('even garage detours respect the UCF academic-core restriction and OSM no/private tags', () => {
  const all = [...routes.through, ...(Object.values(routes.circulation || {}).flat()),
    ...Object.values(routes).flatMap(inbound => [...inbound, ...inbound.outbound])];
  for (const route of all) for (const {a, b, roadIndex} of route.segments) {
    assert.ok(![21, 32, 39, 43, 54, 56, 73, 74, 75, 76, 79].includes(roadIndex), `restricted road ${roadIndex}`);
    if (roadIndex === 23) assert.ok(a[0] <= -524.6 && b[0] <= -524.6, 'only the Gemini intersection at Aquarius Agora');
  }
});

test('sparse background cars actually visit the south interior loop with no garage turnover', () => {
  const sim = createJourneys(routes);
  const cars = new Set(), loopCars = new Set();
  let peak = 0;
  for (let t = 0; t < 48*900; t += 30) {
    if (t % 900 === 0) sim.add(t, {A:[40,100,0,0]});
    const active = sim.at(t);
    peak = Math.max(peak, active.length);
    for (const {key, direction, roadIndex} of active) {
      assert.equal(direction, 'through');
      cars.add(key);
      if ([16,38].includes(roadIndex)) loopCars.add(key);
    }
  }
  assert.ok(loopCars.size >= 2, `${loopCars.size} cars on Andromeda Loop North`);
  assert.ok(cars.size < 9 && peak <= 3, `${cars.size} total cars; peak ${peak}`);
});
