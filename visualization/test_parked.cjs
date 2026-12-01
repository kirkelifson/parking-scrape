const {test} = require('node:test');
const assert = require('node:assert/strict');
const {plan, occupiedSlots} = require('./parked.js');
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
  for (const campus of Object.values(window.UCFCampus)) {
    const unit = Math.max(...campus.size) / 96;
    for (const [id, raw] of Object.entries(campus.garages)) {
      const garage = {...raw, h: raw.h * 2.6};
      const {slots, levels} = plan(id, garage, unit);
      assert.deepEqual(slots, plan(id, garage, unit).slots);
      const visible = slots.slice(0, occupiedSlots(slots.length, [28, 100]));
      assert.equal(new Set(visible.map(p => p.level)).size, levels + 1);
      assert.equal(new Set(visible.map(p => p.side)).size, 4);
      for (const [i, a] of slots.entries()) {
        assert.ok(Math.abs(a.x - garage.x) > garage.w * .38 || Math.abs(a.z - garage.z) > garage.d * .38);
        for (const b of slots.slice(0, i)) {
          if (a.level !== b.level) continue;
          const extent = (p, axis) => (p.side < 2 === (axis === 'x') ? p.width : p.length) / 2;
          assert.ok(Math.abs(a.x - b.x) >= extent(a, 'x') + extent(b, 'x') ||
                    Math.abs(a.z - b.z) >= extent(a, 'z') + extent(b, 'z'));
        }
      }
    }
  }
});
