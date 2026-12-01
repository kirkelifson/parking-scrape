const {test} = require('node:test');
const assert = require('node:assert/strict');
const { lightingPalette } = require('./scene.js');
const { occupancyStatus } = require('./parked.js');

test('the replay palette brightens during day and enables lights only after dark', () => {
  const night = lightingPalette(0), twilight = lightingPalette(.5), day = lightingPalette(1);
  assert.ok(night.tint[2] > night.tint[0], 'cool moonlight');
  assert.ok(day.tint.every((channel, i) => channel > twilight.tint[i] && twilight.tint[i] > night.tint[i]));
  assert.equal(night.glow, 1);
  assert.ok(twilight.glow > 0 && twilight.glow < 1);
  assert.equal(day.glow, 0);
  assert.notDeepEqual(night.sky, day.sky);
});

test('garage highlights use exact occupancy, never a missing or invalid reading', () => {
  assert.equal(occupancyStatus([0, 1200]), 'empty');
  assert.equal(occupancyStatus([1200, 1200]), 'full');
  for (const sample of [null, [1, 1200], [1199, 1200], [0, 0], [1201, 1200], [-1, 1200]]) {
    assert.equal(occupancyStatus(sample), null);
  }
});
