const {test} = require('node:test');
const assert = require('node:assert/strict');
const details = require('./campus-detail.js');

test('mapped mall preserves three discrete lawns on the arena-to-Union axis', () => {
  assert.equal(details.mall.length, 3);
  const centers = details.mall.map(poly => poly.reduce(([x,z], p) => [x+p[0]/poly.length,z+p[1]/poly.length], [0,0]));
  assert.ok(centers.every(([x,z], i) => i === 0 || (z > centers[i-1][1] && x < centers[i-1][0])));
  assert.ok(details.memorial[1] > centers[2][1]);
  assert.ok(details.landmarks.arena[1] < centers[0][1]);
  assert.ok(details.landmarks.union[1] > details.memorial[1]);
});

test('main board adds mapped walking paths, waters, parking and fields', () => {
  assert.ok(details.paths.length > 120);
  for (const key of ['water', 'parking', 'fields', 'woods']) assert.ok(details[key].length > 2, key);
  assert.ok(details.reflecting.length >= 8);
});
