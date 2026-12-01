const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const {layoutCampus} = require('./map-layout.js');
global.window = {};
require('./campus.js');

const streetIds = routes => new Set(routes.flatMap(route => route.segments.map(s => s.roadIndex).filter(i => Number.isInteger(i) && i >= 0)));

test('alternate trips use additional mapped roads on both campuses without replacing normal trips', () => {
  for (const [name, campus] of Object.entries(window.UCFCampus)) {
    const {routes} = layoutCampus(campus, traffic, Math.max(...campus.size) / 96);
    const all = Object.values(routes).flatMap(list => [...list, ...list.outbound]);
    const ordinary = streetIds(all.filter(route => !route.alternate));
    const extra = [...streetIds(all.filter(route => route.alternate))].filter(id => !ordinary.has(id));
    assert.ok(extra.length >= 6, `${name}: only ${extra.length} additional roads`);
    assert.ok(all.filter(r => !r.alternate).length >= Object.keys(routes).length * 4);
    for (const route of all.filter(r => r.alternate)) {
      assert.equal(new Set(route.points.map(p => p.join(','))).size, route.points.length, 'detours cannot loop back');
    }
  }
});

test('busy replay traffic sometimes takes the alternate roads but still queues on regular arrivals', () => {
  for (const campus of Object.values(window.UCFCampus)) {
    const {routes} = layoutCampus(campus, traffic, Math.max(...campus.size) / 96);
    const simulation = traffic.createJourneys(routes);
    const samples = Object.fromEntries(Object.keys(routes).map(id => [id, [70, 100, 60, 60]]));
    const seen = new Map();
    let queued = false;
    for (let time = 0; time < 19800; time += 60) {
      if (time % 900 === 0) simulation.add(time, samples);
      for (const car of simulation.at(time)) {
        queued ||= car.waiting;
        seen.set(car.key, car);
      }
    }
    const alternate = [...seen.values()].filter(car => car.alternate);
    assert.deepEqual(new Set(alternate.map(car => car.direction)), new Set(['in','out']));
    assert.ok(alternate.length < seen.size / 2, `${alternate.length} of ${seen.size}`);
    assert.ok(queued);
  }
});
