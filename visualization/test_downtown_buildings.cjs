const {test} = require('node:test');
const assert = require('node:assert/strict');
const layout = require('./map-layout.js');
const traffic = require('./traffic.js');
global.window = {};
require('./campus.js');
const source = window.UCFCampus.downtown;
const {campus, corridors} = layout.layoutCampus(source, traffic, Math.max(...source.size)/96);
const byId = new Map(campus.contextBuildings.map(p => [p.id, p]));

function overlaps(plan, road) {
  const ex = (points,axis) => [Math.min(...points.map(p => p[axis])), Math.max(...points.map(p => p[axis]))];
  if ([0,1].some(i => {const a=ex(plan.polygon,i), b=ex(road,i); return a[1]<=b[0] || b[1]<=a[0];})) return 0;
  return layout.buildingOverlapArea(plan,road);
}

test('Downtown renders mapped buildings across Creative Village, the arena district and the east skyline', () => {
  assert.ok(byId.size >= 800, `${byId.size} mapped outlines`);
  assert.equal(campus.buildings.length, 0, 'the old campus box outlines do not also render');
  assert.equal(byId.get('w947393085')?.levels, 4, 'Dr. Phillips Academic Commons');
  assert.equal(byId.get('w884973386')?.levels, 15, 'UnionWest at Creative Village');
  assert.equal(byId.get('w47026385')?.levels, 5, 'Orlando Public Library');
  assert.equal(byId.has('w49841136'), false, 'the separately modelled Amelia Garage is not duplicated');
  assert.equal(byId.has('w947393081'), false, 'the separately modelled Parramore Garage is not duplicated');
});

test('mapped Downtown masses keep building tiers and courtyard holes without intruding into street corridors', () => {
  const kia=byId.get('w400479593');
  assert.equal(kia?.name, 'Kia Center');
  assert.ok(kia.parts.some(p=>p.height===47), 'mapped upper arena roof');
  const courthouse=byId.get('w44034950');
  assert.equal(courthouse.height, 23, 'only the podium occupies the entire block');
  assert.ok(courthouse.parts.some(p=>p.height===130), 'courthouse tower');
  assert.equal(byId.get('r13152091')?.holes?.length, 2, 'Modera Creative Village has open courtyards');
  for (const plan of [kia,courthouse,byId.get('w810278888'),byId.get('r13152091')]) {
    for (const {area} of corridors) assert.ok(overlaps(plan,area)<.001, `${plan.id} clears roadway`);
  }
});
