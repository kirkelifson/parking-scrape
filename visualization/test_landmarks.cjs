const {test} = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const {layoutCampus, polygonOverlapArea} = require('./map-layout.js');
global.window = {};
require('./campus.js');

test('Main Campus landmark shells retain their mapped diagonals and stay off paved roads', () => {
  const {main, downtown} = window.UCFCampus;
  const {campus, corridors} = layoutCampus(main,traffic,Math.max(...main.size)/96);
  for (const id of ['arena','union','library','millican','alumni','recreation']) {
    const mapped = main.detail.footprints[id], plan = campus.landmarks[id];
    assert.ok(mapped.length>4 && plan.height>6, id);
    const diagonal = plan.polygon.some(([x,z],i)=>{
      const [a,b]=plan.polygon[(i+1)%plan.polygon.length];
      return Math.abs(a-x)>4 && Math.abs(b-z)>4;
    });
    assert.ok(diagonal,id);
    const fraction = polygonOverlapArea(plan.polygon,[[ -910,-910],[910,-910],[910,910],[-910,910]]) /
      polygonOverlapArea(mapped,[[-910,-910],[910,-910],[910,910],[-910,910]]);
    assert.ok(fraction>.94 && fraction<1.06,id);
    assert.ok(corridors.every(({area})=>polygonOverlapArea(plan.polygon,area)<.03),id);
    for(const [x,z,w,d] of campus.buildings) {
      assert.ok(polygonOverlapArea(plan.polygon,[[x-w/2,z-d/2],[x+w/2,z-d/2],[x+w/2,z+d/2],[x-w/2,z+d/2]])<.03,id);
    }
  }
  assert.deepEqual(layoutCampus(downtown,traffic,10).campus.landmarks,{});
});

test('the water tower is a standalone landmark west of Libra Drive and north of Libra Garage', () => {
  const {main, downtown} = window.UCFCampus;
  const {waterTower, garages: {Libra}} = main;
  assert.ok(waterTower);
  assert.ok(waterTower.x < Libra.x && waterTower.z < Libra.z);
  assert.ok(Math.hypot(waterTower.x - Libra.x, waterTower.z - Libra.z) < 220);
  assert.ok(waterTower.height > waterTower.diameter * 2);
  assert.equal(downtown.waterTower, undefined);
  assert.equal(main.garages['Water Tower'], undefined);
});

test('the water tower has one outward-facing UCF wordmark on its west side', () => {
  const {buildWaterTower} = require('./scene.js');
  assert.equal(typeof buildWaterTower,'function');
  const main = window.UCFCampus.main;
  const {waterTower:tower} = layoutCampus(main,traffic,Math.max(...main.size)/96).campus;
  const painted = [];
  buildWaterTower({box() {}, quad(a,b,c,d,color) {
    if (color===0x1d292a) painted.push([a,b,c,d]);
  }, mesh:()=>({})},tower);
  assert.equal(painted.length,28,'one set of UCF glyphs, not a second copy at the back');
  assert.ok(painted.flat().every(([x,,z])=>x<tower.x && Math.hypot(x-tower.x,z-tower.z)>tower.diameter*.43));
  const dx = painted.flat().reduce((sum,[x])=>sum+x-tower.x,0);
  const dz = painted.flat().reduce((sum,[,,z])=>sum+z-tower.z,0);
  assert.ok(dx<0 && Math.abs(dz/dx)<.25,'lettering faces almost due west');
  assert.ok(painted[0][0][2] < painted.at(-1)[0][2],'reads U–C–F from left to right facing east');
});
