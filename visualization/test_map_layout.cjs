const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const {roadArea, layoutCampus, interiorsOverlap, polygonOverlapArea} = require('./map-layout.js');
global.window = {};
require('./campus.js');

test('angled road pavement and shoulders are cut flush at the board, with no floating caps', () => {
  const area = roadArea([0, -2], [10, 7], 4, 4, [20, 20]);
  assert.ok(area.every(([x, z]) => x >= -10 && x <= 10 && z >= -10 && z <= 10));
  assert.ok(area.filter(([x]) => x === 10).length >= 2, 'a full-width edge cut');
  assert.deepEqual(roadArea([20, 0], [22, 0], 2, 2, [20, 20]), []);
});

test('outward streets close short rim gaps without extending connected or inward-facing stubs', () => {
  const {main, downtown} = window.UCFCampus;
  const streets = traffic.streetPaths(main);
  assert.deepEqual(streets[24].at(-1), main.roads[24].at(-1));
  assert.equal(streets[40][0][1], main.size[1]/2);
  assert.equal(traffic.streetPaths(downtown), downtown.roads);
});

test('no context buildings or garage walls occupy the street corridors on either campus', () => {
  for (const source of Object.values(window.UCFCampus)) {
    const unit = Math.max(...source.size) / 96;
    const {campus, corridors} = layoutCampus(source, traffic, unit);
    const streets = corridors.filter(c => c.kind === 'street');
    const sourceCount = (source.eola?.buildings ?? source.buildings ?? []).length;
    assert.ok(campus.buildings.length + campus.contextBuildings.length >= .87 * sourceCount, 'preserve campus context');
    for (const building of campus.buildings) assert.ok(corridors.every(c => !interiorsOverlap(building, c.area)), building.join(','));
    if (source.waterTower) {
      const {x,z,diameter,foundation} = campus.waterTower;
      assert.ok(foundation > 0);
      assert.ok(Math.hypot(x-source.waterTower.x,z-source.waterTower.z) < diameter);
      assert.ok(corridors.every(c => !interiorsOverlap([x,z,foundation,foundation], c.area)), 'keep the tower base clear of the road');
    }
    const routes = traffic.buildRoutes(campus);
    for (const [id, garage] of Object.entries(campus.garages)) {
      const {access,polygon} = garage;
      assert.ok(streets.every(c => polygonOverlapArea(polygon, c.area) < .001), `Garage ${id}`);
      const [ex,ez] = access.at(-1);
      const {normal:[nx,nz],edge} = traffic.garagePortal(garage);
      assert.ok(Math.abs(ex*nx+ez*nz-edge) < .01);
      assert.ok(routes[id].length && routes[id].outbound.length, `${id} stays connected`);
    }
    for (const axis of [0,1]) for (const sign of [-1,1]) {
      const rim = campus.size[axis]*sign/2;
      assert.ok(streets.some(({area}) => area.filter(p => p[axis] === rim).length >= 2));
    }
  }
});
