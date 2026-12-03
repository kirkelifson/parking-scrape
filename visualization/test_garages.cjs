const {test} = require('node:test');
const assert = require('node:assert/strict');
const L = require('./map-layout.js');
const T = require('./traffic.js');
global.window = {};
require('./campus.js');

// Projected OSM way areas (m²) and bearing of a principal long wall relative to east/south.
const sourceGeometry = {
  A: [11610, 55.4, [-440.8,373.3]], B: [9925,-8.9,[84.2,643.8]],
  C: [14617,90.1,[468.1,105]], D: [9922,46.6,[398.8,-237.7]],
  H: [10841,-16.5,[-109.9,-279.2]], I: [9955,8.1,[-476.7,175.7]],
  Libra: [5558,83.2,[380.6,692.9]], Amelia: [5375,.3,[135.2,40.9]],
  Parramore: [5683,-.4,[-224.1,332.8]],
};
const box = ([x,z,w,d]) => [[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]];

for (const [site, source] of Object.entries(window.UCFCampus)) {
  test(`${site}: garages preserve mapped mass and bearings and meet the street at their real facade`, () => {
    const {campus, routes, corridors} = L.layoutCampus(source, T, Math.max(...source.size)/96);
    const obstacles = campus.buildings.map(box);
    for (const [id,g] of Object.entries(campus.garages)) {
      const [area,bearing,entrance] = sourceGeometry[id];
      assert.ok(g.polygon?.length >= 4, `${id}: no garage footprint`);
      assert.ok(Math.abs(Math.abs(L.signedArea(g.polygon))/area-1) < .09, `${id}: footprint mass`);
      assert.ok(g.polygon.some(([x,z],i) => {
        const [a,b] = g.polygon[(i+1)%g.polygon.length];
        const angle = Math.atan2(b-z,a-x)*180/Math.PI;
        return Math.hypot(a-x,b-z)>35 && Math.abs(Math.sin((angle-bearing)*Math.PI/180)) < .013;
      }), `${id}: heading`);
      for (const {area,kind} of corridors) assert.ok(L.polygonOverlapArea(g.polygon,area)<.01, `${id}: ${kind} crosses structure`);
      for (const area of obstacles) assert.ok(L.polygonOverlapArea(g.polygon,area)<.01, `${id}: context crosses structure`);
      const door = g.access.at(-1), portal = T.garagePortal(g);
      assert.ok(Math.hypot(door[0]-entrance[0],door[1]-entrance[1]) < (id==='Amelia'?7:1), `${id}: entrance`);
      assert.ok(Math.abs(door[0]*portal.normal[0]+door[1]*portal.normal[1]-portal.edge)<.001, `${id}: door on wall`);
      assert.ok(routes[id].length && routes[id].outbound.length, id);
      for (const route of routes[id]) assert.deepEqual(route.points.at(-1),door);
      for (const route of routes[id].outbound) assert.deepEqual(route.points[0],door);
    }
  });
}
