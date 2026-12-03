const {test} = require('node:test');
const assert = require('node:assert/strict');
const T = require('./traffic.js');
const {plan} = require('./parked.js');
const {layoutCampus, interiorsOverlap, polygonOverlapArea} = require('./map-layout.js');
global.window = {};
require('./campus.js');

test('streets retain physical lane widths and both campuses share car dimensions', () => {
  const {CAR, LANE_WIDTH} = T;
  for (const source of Object.values(window.UCFCampus)) {
    const unit = Math.max(...source.size) / 96;
    for (let i = 0; i < source.roads.length; i++) {
      const {width, lanes} = T.roadStyle(source, i);
      if (source.mappedStreets) {
        assert.equal(width, source.roadMeta[i].width);
        assert.equal(lanes, source.roadMeta[i].lanes);
        assert.ok(width / lanes >= CAR.width && width / lanes <= LANE_WIDTH);
      } else assert.equal(width / lanes, LANE_WIDTH);
    }
    const {campus, turnPockets, corridors} = layoutCampus(source, T, unit);
    assert.ok(turnPockets.every(p => p.width === LANE_WIDTH));
    for (const [id,g] of Object.entries(campus.garages)) {
      assert.ok(corridors.every(({area}) => polygonOverlapArea(g.polygon, area) < .005), id);
      const {slots} = plan(id, g);
      assert.ok(slots.length > 40);
      assert.ok(slots.every(s => s.width === CAR.width && s.length === CAR.length && s.height === CAR.height));
    }
  }
});

test('car footprints stay out of adjusted buildings throughout the mapped replay routes', () => {
  const {CAR} = T;
  for (const source of Object.values(window.UCFCampus)) {
    const unit = Math.max(...source.size) / 96;
    const {campus, routes} = layoutCampus(source, T, unit);
    const buildings = campus.buildings;
    for (const [id, paths] of Object.entries(routes)) for (const route of [...paths, ...paths.outbound]) {
      const inbound = paths.includes(route);
      for (let s = .5; s < route.total; s += 1) {
        const {x,z,dx,dz} = T.carPose(route,s,inbound);
        const footprint = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([f,r]) => [x+dx*f*CAR.length/2-dz*r*CAR.width/2,z+dz*f*CAR.length/2+dx*r*CAR.width/2]);
        assert.ok(!buildings.some(b => Math.abs(x-b[0]) < b[2]/2+4 && Math.abs(z-b[1]) < b[3]/2+4 && interiorsOverlap(b,footprint)), `${id} ${x.toFixed(2)},${z.toFixed(2)}`);
      }
    }
  }
});

test('visible moving cars stay out of garage facades and buildings, including queued trips', () => {
  const {CAR} = T;
  for (const source of Object.values(window.UCFCampus)) {
    const {campus, routes} = layoutCampus(source, T, Math.max(...source.size) / 96);
    const obstacles = campus.buildings, garages = Object.values(campus.garages).map(g=>g.polygon);
    for (const [id, paths] of Object.entries(routes)) {
      const sim = T.createJourneys({[id]: paths});
      sim.add(0, {[id]: [100, 200, 120, 120]});
      let sawQueue = false;
      for (let time = 0; time < 22000; time += 17) {
        for (const {x,z,dx,dz,opacity,waiting} of sim.at(time)) {
          if (opacity <= 0) continue;
          sawQueue ||= waiting;
          const footprint = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([f,r]) => [x+dx*f*CAR.length/2-dz*r*CAR.width/2,z+dz*f*CAR.length/2+dx*r*CAR.width/2]);
          assert.ok(!obstacles.some(b => Math.abs(x-b[0]) < b[2]/2+4 && Math.abs(z-b[1]) < b[3]/2+4 && interiorsOverlap(b,footprint)) &&
            !garages.some(p=>polygonOverlapArea(p,footprint)>.001), `${id} ${x.toFixed(2)},${z.toFixed(2)}`);
        }
      }
      assert.ok(sawQueue, id);
    }
  }
});
