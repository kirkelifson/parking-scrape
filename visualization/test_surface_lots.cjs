const test = require('node:test');
const assert = require('node:assert/strict');
const traffic = require('./traffic.js');
const layout = require('./map-layout.js');
const {create, contains} = require('./surface-lots.js');
global.window = {};
require('./campus.js');
const day=Date.UTC(2025,8,19)/1000;
const prepare = source => layout.layoutCampus(source,traffic,Math.max(...source.size)/96);
const {campus,corridors} = prepare(window.UCFCampus.main);
const model = create(campus,corridors);

test('ground stalls are fitted to mapped lots across Main Campus', () => {
  assert.ok(model.lots.length>=6);
  for (const lot of model.lots) {
    assert.ok(campus.detail.parking.includes(lot.polygon));
    assert.ok(lot.bays.length>=3,lot.id);
    for(const {point} of lot.bays) assert.ok(contains(lot.polygon,point));
  }
  const downtown=prepare(window.UCFCampus.downtown);
  assert.deepEqual(create(downtown.campus,downtown.corridors).at(day),[]);
});

test('a car pulls into a bay, dwells for a while, and eventually drives out with the same identity', () => {
  const found=new Map();
  for(let t=day+6*3600;t<day+21*3600;t+=30) for(const car of model.at(t)) {
    if (!found.has(car.key)) found.set(car.key,{phases:new Set(),parked:[],lot:car.lot});
    const item=found.get(car.key);
    item.phases.add(car.phase);
    if(car.phase==='parked') item.parked.push([t,car.x,car.z,car.dx,car.dz]);
  }
  const parkedLots=new Set();
  for (const {lot,phases,parked} of found.values()) if(phases.size===3) {
    parkedLots.add(lot);
    assert.ok(parked.at(-1)[0]-parked[0][0]>=1800);
    for(const [, ...pose] of parked) assert.deepEqual(pose,parked[0].slice(1));
  }
  assert.ok(parkedLots.size>=6);
  assert.deepEqual(model.at(day+14*3600),create(campus,corridors).at(day+14*3600));
});

test('moving lot cars avoid parked neighbors and the garage traffic corridors', () => {
  const byLot = new Map(model.lots.map(lot=>[lot.id,lot]));
  for(let t=day+8*3600;t<day+22*3600;t+=65) {
    const cars=model.at(t);
    for(const [i,a] of cars.entries()) {
      assert.ok(cars.slice(i+1).every(b=>traffic.separation(a,b)>=0),a.key);
      const {x,z,dx,dz}=a;
      const corners=[[-1,-1],[1,-1],[1,1],[-1,1]].map(([u,v])=>[
        x+u*dx*2.6-v*dz*1.3,z+u*dz*2.6+v*dx*1.3]);
      assert.ok(byLot.get(a.lot).nearby.every(({area})=>layout.polygonOverlapArea(corners,area)<.04),a.key);
    }
  }
});
