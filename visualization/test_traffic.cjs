const {test} = require('node:test');
const assert = require('node:assert/strict');
const {buildRoutes, drivePhase, roadStyle, streetPaths} = require('./traffic.js');
global.window = {};
require('./campus.js');

test('Gemini carriageways have two same-direction lanes, except the single slip lane', () => {
  const {main, downtown} = window.UCFCampus, unit = main.size[0] / 96;
  for (const i of [6, 7, 8, 9, 10, 11, 13, 17, 20, 25, 26, 42, 44]) {
    const {paint, lanes, width} = roadStyle(main, i, unit);
    assert.equal(paint, 'one-way', i);
    assert.equal(lanes, 2, i);
    assert.ok(width < 11, `do not pave over Gemini's median (${i})`);
  }
  assert.equal(roadStyle(main, 46, unit).lanes, 1);
  for (const [campus, i] of [[main, 21], [downtown, 27]]) {
    assert.equal(roadStyle(campus, i, unit).paint, 'two-way');
    assert.equal(roadStyle(campus, i, unit).lanes, 2);
  }
  assert.equal(roadStyle(main, 72, unit).paint, 'access');
});

test('motion continues across adjacent replay frames', () => {
  assert.equal(drivePhase(900, 1), drivePhase(1800, 0));
  assert.equal(drivePhase(1800, 1), drivePhase(2700, 0));
  assert.equal(drivePhase(0, .75), .25);
});

test('every garage connects to a long and varied campus street route', () => {
  for (const campus of Object.values(window.UCFCampus)) {
    const routes = buildRoutes(campus);
    for (const [id, garage] of Object.entries(campus.garages)) {
      assert.ok(routes[id].length >= 2, id);
      for (const route of routes[id]) {
        assert.ok(route.total > Math.min(...campus.size) * .24, `${id}: ${route.total}`);
        assert.deepEqual(route.points.at(-1), garage.access.at(-1));
      }
    }
  }
});

test('routes travel forwards on both mapped Gemini carriageways, inbound and outbound', () => {
  const campus = window.UCFCampus.main, routes = buildRoutes(campus);
  const streets = streetPaths(campus);
  const traversed = new Set();
  for (const paths of Object.values(routes)) {
    assert.ok(paths.outbound?.length >= 2);
    for (const route of [...paths, ...paths.outbound]) {
      for (const {a, b, roadIndex} of route.segments) {
        if (roadStyle(campus, roadIndex, 1).paint !== 'one-way') continue;
        const road = streets[roadIndex];
        const following = road.slice(1).some((end, i) => {
          const start = road[i], dx = end[0] - start[0], dz = end[1] - start[1];
          const liesOn = ([x, z]) => {
            const dot = (x - start[0]) * dx + (z - start[1]) * dz;
            return Math.abs((x - start[0]) * dz - (z - start[1]) * dx) < .2 && dot >= -.2 && dot <= dx * dx + dz * dz + .2;
          };
          return liesOn(a) && liesOn(b) && (b[0] - a[0]) * dx + (b[1] - a[1]) * dz > 0;
        });
        assert.ok(following, `wrong-way travel on road ${roadIndex}`);
        traversed.add(roadIndex);
      }
    }
  }
  assert.ok(traversed.has(8) && traversed.has(9), 'routes use both North carriageways');
});
