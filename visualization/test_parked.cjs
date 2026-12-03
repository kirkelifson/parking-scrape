const {test} = require('node:test');
const assert = require('node:assert/strict');
const {plan, occupiedSlots} = require('./parked.js');
const {layoutCampus, polygonOverlapArea} = require('./map-layout.js');
const traffic = require('./traffic.js');
global.window = {};
require('./campus.js');

test('occupancy draws the rounded percentage and hides cars if no measurement exists', () => {
  assert.equal(occupiedSlots(100, [473, 1000]), 47);
  assert.equal(occupiedSlots(80, [0, 100]), 0);
  assert.equal(occupiedSlots(80, [100, 100]), 80);
  assert.equal(occupiedSlots(80, null), 0);
  assert.equal(occupiedSlots(80, [5, 0]), 0);
});

test('a stable, shuffled subset spreads over perimeter bays without overlapping cars', () => {
  for (const source of Object.values(window.UCFCampus)) {
    const {campus} = layoutCampus(source,traffic,Math.max(...source.size)/96);
    for (const [id, garage] of Object.entries(campus.garages)) {
      const {slots, levels, floor, cores} = plan(id, garage);
      assert.deepEqual(slots, plan(id, garage).slots);
      assert.equal(levels,id==='Libra' ? 6 : 4);
      assert.ok(slots.filter(p=>p.roofRow).length>=12, `${id}: roof is missing interior rows`);
      assert.ok(slots.filter(p=>p.roofRow).every(p=>p.level===levels-1));
      const visible = slots.slice(0, occupiedSlots(slots.length, [28, 100]));
      assert.equal(new Set(visible.map(p => p.level)).size, levels);
      assert.ok(new Set(visible.map(p => p.side)).size >= 4);
      for (const [i, a] of slots.entries()) {
        assert.equal(a.y, floor(a.level));
        const pose = p => ({x:p.x,z:p.z,dx:Math.sin(p.yaw),dz:Math.cos(p.yaw)});
        const {x,z,dx,dz} = pose(a);
        const foot = [[-1,-1],[1,-1],[1,1],[-1,1]].map(([f,r])=>[x+f*dx*a.length/2-r*dz*a.width/2,z+f*dz*a.length/2+r*dx*a.width/2]);
        assert.ok(polygonOverlapArea(garage.polygon,foot) > a.width*a.length-.01,`${id}: stall overhangs the facade`);
        assert.ok(cores.every(c=>polygonOverlapArea(c.bounds,foot)<.01), `${id}: car in stair core`);
        for (const b of slots.slice(0, i)) {
          if (a.level !== b.level) continue;
          assert.ok(traffic.separation(pose(a),pose(b)) >= 0, `${id}: double parked`);
        }
      }
    }
  }
});
