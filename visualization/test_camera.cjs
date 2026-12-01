const {test} = require('node:test');
const assert = require('node:assert/strict');
const {wheelAction, zoomAnchor} = require('./scene.js');

test('Mac trackpad scroll pans, pinch zooms, and Option-scroll orbits', () => {
  assert.deepEqual(wheelAction({deltaX:12, deltaY:30, deltaMode:0}, true), {mode:'pan', x:-12, y:-30});
  assert.equal(wheelAction({deltaX:0, deltaY:-30, deltaMode:0, ctrlKey:true}, true).mode, 'zoom');
  assert.equal(wheelAction({deltaX:10, deltaY:30, deltaMode:0, altKey:true}, true).mode, 'orbit');
  assert.equal(wheelAction({deltaX:0, deltaY:3, deltaMode:1}, true).mode, 'zoom');
  assert.equal(wheelAction({deltaX:0, deltaY:60, deltaMode:0}, false).mode, 'zoom');
});

test('zoom holds the point under the cursor, including when zoom is capped', () => {
  assert.deepEqual(zoomAnchor(1, 2, 100, -40), [-50, 20]);
  assert.deepEqual(zoomAnchor(2, 1, 100, -40), [100, -40]);
  assert.deepEqual(zoomAnchor(2, 2, 100, -40), [0, 0]);
});
